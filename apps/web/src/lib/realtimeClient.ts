import {
  DEFAULT_STICKER_LIBRARY,
  DEFAULT_CLASSIC_CAMERA_EFFECTS,
  DEFAULT_DUO_CAMERA_ACCESSORIES,
  PARTICIPANT_ROLES,
  getParticipantRoleLabel,
  updateClassicCameraEffects,
  isCameraAccessoryId,
  type ClassicCameraEffectChange,
  type AuthoritativeRoomSnapshot,
  type DuoCameraAccessoryChange,
  type BoothMode,
  type ClientToServerMessage,
  type CollaborativeEditorState,
  type EditorOperation,
  type ParticipantRole,
  type PhotoFilterId,
  type PlacedSticker,
  type RoomCapacity,
  type RoomSessionPhase,
  type ScheduledCountdown,
  type ServerToClientMessage,
  type TemplateLayoutId,
  type WebRtcSignalPayload,
} from '@momentos/shared';

export type TransportMode = 'websocket' | 'connecting' | 'broadcast-fallback';
export type WebRtcConnectionState = 'idle' | 'connecting' | 'connected' | 'relay' | 'failed';

export interface SavedRoomSession {
  code: string;
  rejoinToken: string;
  role: ParticipantRole;
}

export interface RoomToastNotice {
  id: string;
  kind: 'join' | 'leave' | 'capacity';
  role: ParticipantRole;
  displayName: string;
  message: string;
  timestamp: number;
}

export interface RealtimeClientState {
  transport: TransportMode;
  role: ParticipantRole | null;
  participantId: string | null;
  rejoinToken: string | null;
  snapshot: AuthoritativeRoomSnapshot | null;
  clockOffsetMs: number;
  rttMs: number | null;
  lastError: string | null;
  lastNotice: RoomToastNotice | null;
  lastScheduledCountdown: ScheduledCountdown | null;
  webrtcState: WebRtcConnectionState;
  forceTurnRelay: boolean;
  turnAvailable: boolean;
  remoteStream: MediaStream | null;
  remoteAudioStream: MediaStream | null;
  remoteStreams: Partial<Record<ParticipantRole, MediaStream>>;
  remoteAudioStreams: Partial<Record<ParticipantRole, MediaStream>>;
  remotePreviews: Partial<Record<ParticipantRole, string>>;
  peerStates: Partial<Record<ParticipantRole, RTCPeerConnectionState>>;
  dataChannelOpen: boolean;
  micEnabled: boolean;
}

type Listener = (state: RealtimeClientState) => void;

const VITE_ENV: Record<string, string | undefined> =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};

const SESSION_STORAGE_KEY = 'momentos.rejoin.session.v1';
const WS_URL =
  VITE_ENV.VITE_WS_URL ||
  (typeof window !== 'undefined' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'
    ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
    : 'ws://localhost:4000/ws');
const CHUNK_SIZE = 16000;
const MAX_FRAME_DATA_URL_LENGTH = 3_500_000;

export interface FlipbookCue {
  action: 'offer' | 'ready' | 'start' | 'cancel';
  attempt: string;
  first?: string;
  second?: string;
  startAt?: number;
}

interface DataChannelChunkMessage {
  type: 'frame-chunk' | 'frame-complete';
  attemptId: string;
  transferId: string;
  role: ParticipantRole;
  frameIndex: number;
  chunkIndex?: number;
  totalChunks?: number;
  chunk?: string;
}

function createInitialLocalEditorState(): CollaborativeEditorState {
  return {
    editorVersion: 1,
    stripTint: '#FFFFFF',
    caption: '',
    stickers: DEFAULT_STICKER_LIBRARY.map((s) => ({ ...s, active: false })),
    placedStickers: [],
    history: [],
    pausedByDisconnect: false,
    lastActor: null,
  };
}

class MomentosRealtimeClient {
  private turnServer: RTCIceServer | null = null;
  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private listeners = new Set<Listener>();
  private clockTimer: number | null = null;

  // WebRTC Multi-Peer Mesh + STUN/TURN + RTCDataChannel (Duo 2 & Squad 4)
  private peers = new Map<ParticipantRole, RTCPeerConnection>();
  private dataChannels = new Map<ParticipantRole, RTCDataChannel>();
  private pendingIceByPeer = new Map<ParticipantRole, RTCIceCandidateInit[]>();
  private signalQueueByPeer = new Map<ParticipantRole, Promise<void>>();
  private disconnectTimers = new Map<ParticipantRole, number>();
  private peerJoinFallbackTimers = new Map<ParticipantRole, number>();
  private lastOfferSentAt = new Map<ParticipantRole, number>();
  private peerRefreshAttempts = new Map<ParticipantRole, { count: number; lastAt: number }>();
  private previewFallbackUntil = 0;
  private peerHadInitialTrack = new Set<ParticipantRole>();
  private knownParticipantIds = new Map<ParticipantRole, string>();
  private wsReconnectTimer: number | null = null;
  private wsReconnectAttempts = 0;
  private localStream: MediaStream | null = null;
  private microphoneTrack: MediaStreamTrack | null = null;
  private receivedRoles = new Set<ParticipantRole>();
  private countdownTimer: number | undefined;

  private acceptCountdown(countdown: ScheduledCountdown, snapshot: AuthoritativeRoomSnapshot) {
    window.clearTimeout(this.countdownTimer);
    this.incomingTransfers.clear();
    this.receivedRoles.clear();
    this.patchState({ lastScheduledCountdown: countdown, snapshot, lastError: null });
    this.countdownTimer = window.setTimeout(() => {
      if (this.state.lastScheduledCountdown?.attemptId !== countdown.attemptId) return;
      this.incomingTransfers.clear();
      const current = this.state.snapshot;
      if (this.bc && current?.countdown?.attemptId === countdown.attemptId) {
        this.patchState({ snapshot: { ...current, countdown: null, phase: 'setup' } });
      }
      this.patchState({ lastScheduledCountdown: null });
    }, 18_000);
  }

  private allowsFrame(role: ParticipantRole, index: number, attemptId: string) {
    const attempt = this.state.lastScheduledCountdown;
    return !!attempt && attempt.attemptId === attemptId && attempt.takeNumber === index + 1 &&
      (!attempt.retakeRole || attempt.retakeRole === role) && !this.receivedRoles.has(role);
  }

  private incomingTransfers = new Map<
    string,
    { role: ParticipantRole; frameIndex: number; totalChunks: number; chunks: string[] }
  >();

  private state: RealtimeClientState = {
    transport: 'broadcast-fallback',
    role: null,
    participantId: null,
    rejoinToken: null,
    snapshot: null,
    clockOffsetMs: 0,
    rttMs: null,
    lastError: null,
    lastNotice: null,
    lastScheduledCountdown: null,
    webrtcState: 'idle',
    forceTurnRelay: false,
    turnAvailable: false,
    remoteStream: null,
    remoteAudioStream: null,
    remoteStreams: {},
    remoteAudioStreams: {},
    remotePreviews: {},
    peerStates: {},
    dataChannelOpen: false,
    micEnabled: false,
  };

  constructor() {
    if (typeof window !== 'undefined' && (window.location.pathname.startsWith('/booth') || new URLSearchParams(window.location.search).has('room'))) {
      this.connectWebSocket();
    }
  }

  private openLocalRoom(code: string) {
    this.bc?.close();
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel('momentos-room-' + code);
    this.bc.onmessage = event => this.handleBroadcastMessage(event.data);
  }

  public getState(): RealtimeClientState {
    return this.state;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private patchState(patch: Partial<RealtimeClientState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private pushNotice(notice: Omit<RoomToastNotice, 'id' | 'timestamp'>): void {
    this.patchState({
      lastNotice: {
        ...notice,
        id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
      },
    });
  }

  public dismissNotice(id?: string): void {
    if (!this.state.lastNotice) return;
    if (id && this.state.lastNotice.id !== id) return;
    this.patchState({ lastNotice: null });
  }

  public getSavedSession(): SavedRoomSession | null {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as SavedRoomSession;
    } catch {
      return null;
    }
  }

  private saveSession(session: SavedRoomSession | null): void {
    try {
      if (!session) {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    } catch {
      // ignore storage quota errors
    }
  }

  public ensureTransport(): void {
    if ((!this.ws || this.ws.readyState === WebSocket.CLOSED) && !this.bc) this.connectWebSocket();
  }

  public retryWebSocketConnection(): void {
    this.connectWebSocket();
  }

  private connectWebSocket(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      this.patchState({ transport: 'connecting' });
      const ws = new WebSocket(WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        if (this.wsReconnectTimer !== null) {
          window.clearTimeout(this.wsReconnectTimer);
          this.wsReconnectTimer = null;
        }
        this.wsReconnectAttempts = 0;
        this.patchState({ transport: 'websocket', lastError: null });
        this.startClockSync();
        const saved = this.getSavedSession();
        if (saved) {
          this.sendWs({
            type: 'room:rejoin',
            code: saved.code,
            rejoinToken: saved.rejoinToken,
          });
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerToClientMessage;
          this.handleServerMessage(msg);
        } catch {
          // ignore invalid JSON
        }
      };

      ws.onerror = () => {
        if (this.state.transport !== 'websocket') {
          this.patchState({ transport: 'broadcast-fallback' });
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.stopClockSync();
        const saved = this.getSavedSession();
        this.patchState({
          lastScheduledCountdown: null,
          transport: saved ? 'connecting' : 'broadcast-fallback',
        });
        if (saved && typeof window !== 'undefined') {
          if (this.wsReconnectTimer !== null) window.clearTimeout(this.wsReconnectTimer);
          const delay = Math.min(4500, Math.round(650 * Math.pow(1.6, this.wsReconnectAttempts++)));
          this.wsReconnectTimer = window.setTimeout(() => {
            this.wsReconnectTimer = null;
            if (this.getSavedSession()) this.connectWebSocket();
          }, delay);
        }
      };
    } catch {
      this.patchState({ transport: 'broadcast-fallback' });
    }
  }

  private startClockSync(): void {
    this.stopClockSync();
    const ping = () => {
      this.sendWs({
        type: 'clock:ping',
        clientSentAt: Date.now(),
      });
    };
    ping();
    this.clockTimer = window.setInterval(ping, 12_000);
  }

  private stopClockSync(): void {
    if (this.clockTimer !== null) {
      window.clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  private sendWs(msg: ClientToServerMessage): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  // ============================================================================
  // TAHAP 4: ROOM & SESSION MANAGEMENT
  // ============================================================================
  private tryLocalEntry = false;

  private reconnectForEntry(retry: () => void): boolean {
    if (this.tryLocalEntry || this.bc || typeof WebSocket === 'undefined') return false;
    if (!this.ws) this.connectWebSocket();
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.CONNECTING) return false;
    const finish = () => {
      ws.removeEventListener('open', finish);
      ws.removeEventListener('close', finish);
      if (ws.readyState === WebSocket.OPEN) retry();
      else if (!this.state.snapshot) {
        this.tryLocalEntry = true;
        try { retry(); } finally { this.tryLocalEntry = false; }
      }
    };
    ws.addEventListener('open', finish);
    ws.addEventListener('close', finish);
    return true;
  }

  public createRoom(params?: {
    displayName?: string;
    mode?: BoothMode;
    maxParticipants?: RoomCapacity;
    takeCount?: number;
    selectedFilter?: PhotoFilterId;
  }): void {
    if (this.reconnectForEntry(() => this.createRoom(params))) return;
    const maxParticipants: RoomCapacity = params?.maxParticipants === 4 ? 4 : 2;
    const sent = this.sendWs({
      type: 'room:create',
      displayName: params?.displayName ?? 'Host',
      mode: params?.mode ?? 'duo',
      maxParticipants,
      takeCount: params?.takeCount ?? 4,
      selectedFilter: params?.selectedFilter ?? 'normal',
    });

    if (!sent) {
      const now = Date.now();
      const code = `MMT-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
      this.openLocalRoom(code);
      const participantId = `host-${now}`;
      const rejoinToken = `tok-host-${now}`;
      const mode = params?.mode ?? 'duo';
      const snapshot: AuthoritativeRoomSnapshot = {
        code,
        version: 1,
        mode,
        maxParticipants,
        phase: 'waiting',
        connectionState: mode === 'solo' ? 'connected' : 'waiting',
        createdAt: now,
        expiresAt: now + 60 * 60 * 1000,
        idleDestroyAt: null,
        takeCount: params?.takeCount ?? 4,
        selectedFilter: params?.selectedFilter ?? 'normal',
        layout: 'strip-1x4',
        retakesRemaining: 3,
        participants: [
          {
            participantId,
            role: 'host',
            displayName: params?.displayName?.trim() || 'Host',
            connected: true,
            ready: false,
            lastSeenAt: now,
            rejoinExpiresAt: null,
          },
        ],
        countdown: null,
        retakePrompt: null,
        syncedFrames: [0, 1, 2, 3, 4, 5, 6, 7].map((frameIndex) => ({
          frameIndex,
          updatedAt: now,
        })),
        editorState: createInitialLocalEditorState(),
      };

      this.saveSession({ code, rejoinToken, role: 'host' });
      this.patchState({
        role: 'host',
        participantId,
        rejoinToken,
        snapshot,
        lastError: null,
      });
      this.bc?.postMessage({ type: 'bc:snapshot', snapshot });
    }
  }

  public joinRoom(rawCode: string, displayName = 'Guest'): void {
    const code = rawCode.trim().toUpperCase();
    if (!code) return;
    if (this.reconnectForEntry(() => this.joinRoom(code, displayName))) return;
    this.patchState({ lastError: null });
    const sent = this.sendWs({
      type: 'room:join',
      code,
      displayName,
    });

    if (!sent) {
      this.openLocalRoom(code);
      const channel = this.bc;
      window.setTimeout(() => {
        if (this.bc === channel && !this.state.role) this.patchState({ lastError: 'Room lokal tidak ditemukan. Periksa kode atau sambungkan server Duo.' });
      }, 4000);
      this.bc?.postMessage({
        type: 'bc:join-request',
        code,
        displayName,
      });
    }
  }

  public rejoinSavedSession(): void {
    const saved = this.getSavedSession();
    if (!saved) return;
    if (this.reconnectForEntry(() => this.rejoinSavedSession())) return;

    const sent = this.sendWs({
      type: 'room:rejoin',
      code: saved.code,
      rejoinToken: saved.rejoinToken,
    });

    if (!sent && this.state.snapshot) {
      this.resumeFromRecoveryWindow();
    }
  }

  private resetRoomSession(lastError: string | null = null): void {
    window.clearTimeout(this.countdownTimer);
    if (this.wsReconnectTimer !== null) {
      window.clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    this.wsReconnectAttempts = 0;
    this.microphoneTrack?.stop();
    this.microphoneTrack = null;
    this.bc?.close();
    this.bc = null;
    this.turnServer = null;
    this.cleanupWebRtc();
    this.saveSession(null);
    this.patchState({
      role: null,
      participantId: null,
      rejoinToken: null,
      snapshot: null,
      lastError,
      lastScheduledCountdown: null,
      webrtcState: 'idle',
      turnAvailable: false,
      forceTurnRelay: false,
      micEnabled: false,
      remoteStream: null,
      remoteAudioStream: null,
      remoteStreams: {},
      remoteAudioStreams: {},
      remotePreviews: {},
      peerStates: {},
      dataChannelOpen: false,
    });
  }

  public leaveRoom(): void {
    if (this.state.snapshot && this.bc) {
      if (this.state.role === 'host') {
        this.broadcastLocalSnapshot({
          ...this.state.snapshot,
          version: this.state.snapshot.version + 1,
          phase: 'ended',
          connectionState: 'error',
          countdown: null,
          editorState: { ...this.state.snapshot.editorState, pausedByDisconnect: true },
        });
      } else if (this.state.role) {
        this.bc.postMessage({
          type: 'bc:leave',
          code: this.state.snapshot.code,
          role: this.state.role,
          participantId: this.state.participantId,
        });
      }
    }
    this.sendWs({ type: 'room:leave' });
    this.resetRoomSession(null);
  }

  public syncConfig(patch: {
    maxParticipants?: RoomCapacity;
    takeCount?: number;
    selectedFilter?: PhotoFilterId;
    layout?: TemplateLayoutId;
    phase?: RoomSessionPhase;
    classicCameraEffect?: ClassicCameraEffectChange;
    flipbookAccessory?: DuoCameraAccessoryChange;
  }): void {
    const sent = this.sendWs({
      type: 'session:config',
      ...patch,
    });

    if (!sent && this.state.snapshot) {
      const accessory = patch.flipbookAccessory;
      if (
        patch.phase !== undefined ||
        (this.state.role !== 'host' &&
          (patch.takeCount !== undefined ||
            patch.selectedFilter !== undefined ||
            patch.maxParticipants !== undefined))
      ) {
        return;
      }
      if (this.state.role && this.state.role !== 'host' && (accessory || patch.classicCameraEffect)) {
        const selection = accessory ?? patch.classicCameraEffect?.accessory;
        if (selection?.role === this.state.role && patch.classicCameraEffect?.overlay === undefined) {
          this.bc?.postMessage({
            type: 'bc:guest-accessory',
            code: this.state.snapshot.code,
            role: this.state.role,
            accessoryId: selection.id,
            flipbook: Boolean(accessory),
          });
        }
        return;
      }
      if ((accessory || patch.classicCameraEffect) && (this.state.role !== 'host' || this.state.snapshot.mode !== 'duo')) return;
      if (patch.maxParticipants === 2) {
        const connectedGuests = this.state.snapshot.participants.filter(
          (p) => p.role !== 'host' && p.connected
        );
        if (connectedGuests.length > 1) {
          this.patchState({
            lastError: 'Tidak bisa ubah ke Duo (2 orang) saat ada lebih dari 2 peserta aktif di room.',
          });
          return;
        }
      }
      const prevMax = this.state.snapshot.maxParticipants ?? 2;
      const nextMax = patch.maxParticipants ?? prevMax;
      let nextParticipants = this.state.snapshot.participants;
      if (nextMax === 2 && prevMax === 4) {
        nextParticipants = nextParticipants.filter(
          (p) => p.role === 'host' || p.connected || p.role === 'guest'
        );
        const connectedGuest = nextParticipants.find((p) => p.role !== 'host' && p.connected);
        if (connectedGuest && connectedGuest.role !== 'guest') {
          nextParticipants = nextParticipants.filter(
            (p) => p.role === 'host' || p === connectedGuest
          );
        }
      }
      const prevLayout = this.state.snapshot.layout;
      const nextEditor = { ...this.state.snapshot.editorState };
      if (patch.layout && patch.layout !== prevLayout) {
        nextEditor.editorVersion += 1;
        nextEditor.lastActor = this.state.role ?? 'host';
        nextEditor.history = [
          ...nextEditor.history,
          {
            opId: `op-layout-${Date.now()}`,
            actor: this.state.role ?? 'host',
            timestamp: Date.now(),
            kind: 'set-layout',
            prevValue: prevLayout,
            nextValue: patch.layout,
          },
        ];
      }
      const next: AuthoritativeRoomSnapshot = {
        ...this.state.snapshot,
        version: this.state.snapshot.version + 1,
        maxParticipants: nextMax,
        participants: nextParticipants,
        takeCount: patch.takeCount ?? this.state.snapshot.takeCount,
        selectedFilter: patch.selectedFilter ?? this.state.snapshot.selectedFilter,
        classicCameraEffects: patch.classicCameraEffect
          ? updateClassicCameraEffects(this.state.snapshot.classicCameraEffects ?? DEFAULT_CLASSIC_CAMERA_EFFECTS, patch.classicCameraEffect)
          : this.state.snapshot.classicCameraEffects,
        flipbookAccessories: accessory ? {
          ...DEFAULT_DUO_CAMERA_ACCESSORIES,
          ...this.state.snapshot.flipbookAccessories,
          [accessory.role]: accessory.id,
        } : this.state.snapshot.flipbookAccessories,
        layout: patch.layout ?? this.state.snapshot.layout,
        editorState: nextEditor,
      };
      this.patchState({ snapshot: next, lastError: null });
      this.broadcastLocalSnapshot(next);
      if (patch.maxParticipants !== undefined && nextMax !== prevMax) {
        const modeLabel = nextMax === 4 ? 'Squad (4 Orang)' : 'Duo (2 Orang)';
        const notice = {
          kind: 'capacity' as const,
          role: (this.state.role ?? 'host') as ParticipantRole,
          displayName: 'Host',
          message: `Mode room diubah ke ${modeLabel}.`,
        };
        this.pushNotice(notice);
        this.bc?.postMessage({ type: 'bc:notice', code: next.code, ...notice });
      }
    }
  }

  private resumeFromRecoveryWindow(): void {
    if (!this.state.snapshot) return;
    const now = Date.now();
    const participants = this.state.snapshot.participants.map((p) => ({
      ...p,
      connected: true,
      ready: false,
      lastSeenAt: now,
      rejoinExpiresAt: null,
    }));
    const next: AuthoritativeRoomSnapshot = {
      ...this.state.snapshot,
      version: this.state.snapshot.version + 1,
      connectionState: participants.length >= 2 ? 'connected' : 'waiting',
      participants,
      editorState: {
        ...this.state.snapshot.editorState,
        pausedByDisconnect: false,
      },
    };
    this.patchState({ snapshot: next, lastError: null });
    this.broadcastLocalSnapshot(next);
  }

  // ============================================================================
  // TAHAP 5: WEBRTC P2P STREAM + STUN/TURN + SYNCHRONIZED CAPTURE & RETAKE
  // ============================================================================
  public setForceTurnRelay(force: boolean): void {
    if (!this.turnServer || this.state.role !== 'host') return;
    this.patchState({ forceTurnRelay: force });
    if (this.peers.size > 0) {
      void this.startWebRtcNegotiation();
    }
  }

  private getLiveLocalVideoTrack(): MediaStreamTrack | null {
    return (
      this.localStream
        ?.getVideoTracks()
        .find((candidate) => candidate.readyState === 'live') ?? null
    );
  }

  public attachLocalStream(stream: MediaStream | null): void {
    const prevTrack = this.getLiveLocalVideoTrack();
    this.localStream = stream;
    const nextTrack = this.getLiveLocalVideoTrack();

    for (const [peerRole, pc] of this.peers.entries()) {
      void this.attachCameraTrack(pc)
        .then(() => {
          // If our camera wasn't ready when the initial SDP ran (or camera switched),
          // always renegotiate cleanly — even on already-connected peers — so all 4
          // Squad browsers bind a valid video SSRC and never stay stuck on black frames.
          if (nextTrack && (!this.peerHadInitialTrack.has(peerRole) || prevTrack?.id !== nextTrack.id)) {
            this.peerHadInitialTrack.add(peerRole);
            this.previewFallbackUntil = Math.max(this.previewFallbackUntil, Date.now() + 6000);
            this.requestPeerRenegotiate(peerRole);
          }
        })
        .catch(() => {
          if (this.peers.get(peerRole) === pc) this.recomputePeerDerivedState();
        });
    }

    // If we are already in a room with connected peers and a live track just became ready,
    // ensure every connected peer has an active or negotiating peer connection.
    if (nextTrack && !prevTrack && this.state.snapshot && this.state.role) {
      this.previewFallbackUntil = Math.max(this.previewFallbackUntil, Date.now() + 6000);
      const connectedOthers = this.state.snapshot.participants.filter(
        (p) => p.connected && p.role !== this.state.role
      );
      for (const other of connectedOthers) {
        const pc = this.peers.get(other.role);
        if (!pc || pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
          this.requestPeerReconnect(other.role);
        }
      }
    }
  }

  public isMicrophoneEnabled(): boolean {
    return Boolean(this.microphoneTrack && this.microphoneTrack.readyState === 'live');
  }

  public async attachMicrophone(track: MediaStreamTrack | null): Promise<void> {
    if (this.microphoneTrack && this.microphoneTrack !== track) {
      this.microphoneTrack.stop();
    }
    this.microphoneTrack = track;
    if (track) {
      track.addEventListener(
        'ended',
        () => {
          if (this.microphoneTrack !== track) return;
          this.microphoneTrack = null;
          this.patchState({ micEnabled: false });
          void Promise.all(
            Array.from(this.peers.values()).map(async (pc) => {
              const sender = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio')?.sender;
              if (sender) await sender.replaceTrack(null).catch(() => {});
            })
          );
        },
        { once: true }
      );
    }
    this.patchState({ micEnabled: Boolean(track && track.readyState === 'live') });
    await Promise.all(
      Array.from(this.peers.values()).map(async (pc) => {
        const transceiver = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio');
        if (transceiver) {
          transceiver.direction = 'sendrecv';
          await transceiver.sender.replaceTrack(track);
        }
      })
    );
  }

  private async attachMicrophoneToPeer(pc: RTCPeerConnection): Promise<void> {
    const transceiver = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio');
    if (transceiver) {
      transceiver.direction = 'sendrecv';
      await transceiver.sender.replaceTrack(this.microphoneTrack);
    }
  }

  private async attachCameraTrack(pc: RTCPeerConnection): Promise<void> {
    const video = pc.getTransceivers().find((transceiver) => transceiver.receiver.track.kind === 'video');
    if (!video) return;
    const track = this.getLiveLocalVideoTrack();
    video.direction = 'sendrecv';
    await video.sender.replaceTrack(track);
  }

  private getIceConfig(): RTCConfiguration {
    const stunList = (
      VITE_ENV.VITE_STUN_URLS ||
      'stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302,stun:stun2.l.google.com:19302'
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const iceServers: RTCIceServer[] = stunList.map((urls) => ({ urls }));
    if (this.turnServer) iceServers.push(this.turnServer);

    return {
      iceServers,
      iceTransportPolicy: this.state.forceTurnRelay ? 'relay' : 'all',
    };
  }

  private enqueuePeerTask(peerRole: ParticipantRole, task: () => Promise<void>): void {
    const prev = this.signalQueueByPeer.get(peerRole) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch(() => {});
    this.signalQueueByPeer.set(peerRole, next);
  }

  private clearDisconnectTimer(peerRole: ParticipantRole): void {
    const timer = this.disconnectTimers.get(peerRole);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.disconnectTimers.delete(peerRole);
    }
  }

  private clearJoinFallbackTimer(peerRole: ParticipantRole): void {
    const timer = this.peerJoinFallbackTimers.get(peerRole);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.peerJoinFallbackTimers.delete(peerRole);
    }
  }

  private requestPeerRenegotiate(peerRole: ParticipantRole): void {
    const snap = this.state.snapshot;
    const myRole = this.state.role;
    if (!snap || !myRole || peerRole === myRole) return;
    const isPeerOnline = snap.participants.some((p) => p.role === peerRole && p.connected);
    if (!isPeerOnline) return;

    const existingPc = this.peers.get(peerRole);
    if (this.isOffererFor(peerRole)) {
      const canInPlace = Boolean(
        existingPc &&
          existingPc.connectionState === 'connected' &&
          existingPc.signalingState === 'stable'
      );
      this.enqueuePeerTask(peerRole, () => this.performOfferToPeer(peerRole, canInPlace));
    } else {
      if (!existingPc || existingPc.connectionState !== 'connected') {
        this.closePeer(peerRole, true, true);
      }
      this.sendWebRtcSignal(peerRole, { kind: 'renegotiate' });
    }
  }

  public requestPeerVideoRefresh(peerRole: ParticipantRole): void {
    const now = Date.now();
    const record = this.peerRefreshAttempts.get(peerRole) ?? { count: 0, lastAt: 0 };
    if (record.count >= 3 || now - record.lastAt < 5000) return;
    this.peerRefreshAttempts.set(peerRole, { count: record.count + 1, lastAt: now });
    this.previewFallbackUntil = Math.max(this.previewFallbackUntil, now + 6000);
    this.requestPeerRenegotiate(peerRole);
  }

  private requestPeerReconnect(peerRole: ParticipantRole): void {
    const snap = this.state.snapshot;
    const myRole = this.state.role;
    if (!snap || !myRole || peerRole === myRole) return;
    const isPeerOnline = snap.participants.some((p) => p.role === peerRole && p.connected);
    if (!isPeerOnline) return;

    if (this.isOffererFor(peerRole)) {
      this.negotiateWithPeer(peerRole);
    } else {
      this.closePeer(peerRole, true, true);
      this.sendWebRtcSignal(peerRole, { kind: 'renegotiate' });
    }
  }

  public needsPreviewFallback(): boolean {
    const snap = this.state.snapshot;
    const myRole = this.state.role;
    if (!snap || !myRole || snap.mode !== 'duo') return false;
    const connectedOthers = snap.participants.filter(
      (p) => p.connected && p.role !== myRole
    );
    if (connectedOthers.length === 0) return false;
    if (Date.now() < this.previewFallbackUntil) return true;

    for (const other of connectedOthers) {
      const pc = this.peers.get(other.role);
      if (!pc || pc.connectionState !== 'connected') return true;
      const remoteVideo = this.state.remoteStreams[other.role]?.getVideoTracks()[0];
      if (!remoteVideo || remoteVideo.readyState !== 'live' || remoteVideo.muted) {
        return true;
      }
    }
    return false;
  }

  public sendPreviewFrame(dataUrl: string): void {
    if (!dataUrl || !this.state.snapshot || !this.state.role) return;
    const sent = this.sendWs({ type: 'peer:preview', dataUrl });
    if (!sent && this.bc) {
      this.bc.postMessage({
        type: 'bc:preview',
        code: this.state.snapshot.code,
        fromRole: this.state.role,
        dataUrl,
      });
    }
  }

  private recomputePeerDerivedState(
    nextStreams: Partial<Record<ParticipantRole, MediaStream>> = this.state.remoteStreams,
    nextAudios: Partial<Record<ParticipantRole, MediaStream>> = this.state.remoteAudioStreams,
    nextPreviews: Partial<Record<ParticipantRole, string>> = this.state.remotePreviews
  ): void {
    const primaryVideo =
      nextStreams.guest ??
      nextStreams.host ??
      nextStreams.guest2 ??
      nextStreams.guest3 ??
      null;
    const primaryAudio =
      nextAudios.guest ??
      nextAudios.host ??
      nextAudios.guest2 ??
      nextAudios.guest3 ??
      null;

    const peerStates: Partial<Record<ParticipantRole, RTCPeerConnectionState>> = {};
    for (const [role, pc] of this.peers.entries()) {
      peerStates[role] = pc.connectionState;
    }

    const pcs = Array.from(this.peers.values());
    const anyConnected = pcs.some((p) => p.connectionState === 'connected');
    const anyConnecting = pcs.some(
      (p) => p.connectionState === 'connecting' || p.connectionState === 'new'
    );
    const allFailed =
      pcs.length > 0 &&
      pcs.every((p) => p.connectionState === 'failed' || p.connectionState === 'disconnected');

    const webrtcState: WebRtcConnectionState =
      pcs.length === 0
        ? 'idle'
        : anyConnected
        ? this.state.forceTurnRelay
          ? 'relay'
          : 'connected'
        : anyConnecting
        ? 'connecting'
        : allFailed
        ? 'failed'
        : 'idle';

    const dataChannelOpen = Array.from(this.dataChannels.values()).some(
      (ch) => ch.readyState === 'open'
    );

    this.patchState({
      remoteStreams: nextStreams,
      remoteAudioStreams: nextAudios,
      remotePreviews: nextPreviews,
      peerStates,
      remoteStream: primaryVideo,
      remoteAudioStream: primaryAudio,
      webrtcState,
      dataChannelOpen,
    });
  }

  private closePeer(peerRole: ParticipantRole, emitState = true, keepPreview = false): void {
    this.clearDisconnectTimer(peerRole);
    this.clearJoinFallbackTimer(peerRole);
    this.lastOfferSentAt.delete(peerRole);
    this.peerRefreshAttempts.delete(peerRole);
    this.peerHadInitialTrack.delete(peerRole);
    const dc = this.dataChannels.get(peerRole);
    if (dc) {
      try {
        dc.close();
      } catch {
        // ignore
      }
      this.dataChannels.delete(peerRole);
    }
    const pc = this.peers.get(peerRole);
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.peers.delete(peerRole);
    }
    this.pendingIceByPeer.delete(peerRole);

    const nextStreams = { ...this.state.remoteStreams };
    const nextAudios = { ...this.state.remoteAudioStreams };
    const nextPreviews = { ...this.state.remotePreviews };
    delete nextStreams[peerRole];
    delete nextAudios[peerRole];
    if (!keepPreview) {
      delete nextPreviews[peerRole];
    }

    if (emitState) {
      this.recomputePeerDerivedState(nextStreams, nextAudios, nextPreviews);
    } else {
      this.state = {
        ...this.state,
        remoteStreams: nextStreams,
        remoteAudioStreams: nextAudios,
        remotePreviews: nextPreviews,
      };
    }
  }

  private ensurePeerConnection(peerRole: ParticipantRole): RTCPeerConnection {
    const existing = this.peers.get(peerRole);
    if (existing) return existing;

    const pc = new RTCPeerConnection(this.getIceConfig());
    this.peers.set(peerRole, pc);

    pc.onicecandidate = (ev) => {
      if (this.peers.get(peerRole) === pc && ev.candidate && ev.candidate.candidate) {
        this.sendWebRtcSignal(peerRole, {
          kind: 'ice',
          candidate: ev.candidate.toJSON() as unknown as Record<string, unknown>,
        });
      }
    };

    pc.ontrack = (ev) => {
      if (this.peers.get(peerRole) !== pc) return;
      const track = ev.track;

      const publishTrack = () => {
        if (this.peers.get(peerRole) !== pc) return;
        if (track.kind === 'audio') {
          const existing = this.state.remoteAudioStreams[peerRole];
          const sameTrack = existing?.getAudioTracks()[0]?.id === track.id;
          const nextAudios = sameTrack
            ? this.state.remoteAudioStreams
            : { ...this.state.remoteAudioStreams, [peerRole]: new MediaStream([track]) };
          this.recomputePeerDerivedState(this.state.remoteStreams, nextAudios, this.state.remotePreviews);
        } else {
          const existing = this.state.remoteStreams[peerRole];
          const sameTrack = existing?.getVideoTracks()[0]?.id === track.id;
          const nextStreams = sameTrack
            ? this.state.remoteStreams
            : { ...this.state.remoteStreams, [peerRole]: new MediaStream([track]) };
          this.recomputePeerDerivedState(nextStreams, this.state.remoteAudioStreams, this.state.remotePreviews);
        }
      };

      track.onunmute = () => {
        this.peerRefreshAttempts.delete(peerRole);
        publishTrack();
      };
      track.onmute = () => {
        if (this.peers.get(peerRole) === pc) this.recomputePeerDerivedState();
      };
      publishTrack();
    };

    const handleHealthChange = () => {
      if (this.peers.get(peerRole) !== pc) return;
      const st = pc.connectionState;
      const iceSt = pc.iceConnectionState;

      if (st === 'connected' || iceSt === 'connected' || iceSt === 'completed') {
        this.clearDisconnectTimer(peerRole);
      } else if (st === 'failed' || iceSt === 'failed') {
        this.clearDisconnectTimer(peerRole);
        if (this.turnServer && !this.state.forceTurnRelay) {
          this.state = { ...this.state, forceTurnRelay: true };
        }
        const retryTimer = window.setTimeout(() => {
          if (this.peers.get(peerRole) === pc) {
            this.requestPeerReconnect(peerRole);
          }
        }, 1200);
        this.disconnectTimers.set(peerRole, retryTimer);
      } else if (st === 'disconnected' || iceSt === 'disconnected') {
        if (!this.disconnectTimers.has(peerRole)) {
          const healTimer = window.setTimeout(() => {
            this.disconnectTimers.delete(peerRole);
            const currentPc = this.peers.get(peerRole);
            if (
              currentPc === pc &&
              (pc.connectionState === 'disconnected' ||
                pc.connectionState === 'failed' ||
                pc.iceConnectionState === 'disconnected' ||
                pc.iceConnectionState === 'failed')
            ) {
              this.requestPeerReconnect(peerRole);
            }
          }, 2800);
          this.disconnectTimers.set(peerRole, healTimer);
        }
      }

      this.recomputePeerDerivedState();
    };

    pc.onconnectionstatechange = handleHealthChange;
    pc.oniceconnectionstatechange = handleHealthChange;

    pc.ondatachannel = (ev) => {
      if (this.peers.get(peerRole) === pc) this.setupDataChannel(peerRole, ev.channel);
    };

    return pc;
  }

  private flipbookCueListeners = new Set<(cue: FlipbookCue) => void>();

  public onFlipbookCue(listener: (cue: FlipbookCue) => void) {
    this.flipbookCueListeners.add(listener);
    return () => { this.flipbookCueListeners.delete(listener); };
  }

  public sendFlipbookCue(cue: FlipbookCue): boolean {
    if (!this.state.snapshot) return false;
    let sentAny = false;
    for (const channel of this.dataChannels.values()) {
      if (channel.readyState !== 'open') continue;
      try {
        channel.send(JSON.stringify({ type: 'flipbook-cue', room: this.state.snapshot.code, ...cue }));
        sentAny = true;
      } catch {
        // ignore closed channel
      }
    }
    return sentAny;
  }

  private setupDataChannel(peerRole: ParticipantRole, channel: RTCDataChannel): void {
    this.dataChannels.set(peerRole, channel);
    channel.onopen = () => {
      if (this.dataChannels.get(peerRole) === channel) this.recomputePeerDerivedState();
    };
    channel.onclose = () => {
      if (this.dataChannels.get(peerRole) === channel) this.recomputePeerDerivedState();
    };
    channel.onmessage = (ev) => {
      if (this.dataChannels.get(peerRole) !== channel) return;
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg?.type === 'flipbook-cue') {
          if (!this.state.snapshot || msg.room !== this.state.snapshot.code || typeof msg.attempt !== 'string' ||
            msg.attempt.length > 64 || !['offer', 'ready', 'start', 'cancel'].includes(msg.action)) return;
          for (const listener of this.flipbookCueListeners) listener(msg);
          return;
        }
        this.handleDataChannelChunk(msg);
      } catch {
        // ignore invalid chunk
      }
    };
  }

  private handleDataChannelChunk(msg: DataChannelChunkMessage): void {
    if (!msg || !this.allowsFrame(msg.role, msg.frameIndex, msg.attemptId) || msg.role === this.state.role || !PARTICIPANT_ROLES.includes(msg.role) ||
        !Number.isInteger(msg.frameIndex) || msg.frameIndex < 0 || msg.frameIndex >= 8 ||
        typeof msg.transferId !== 'string' || msg.transferId.length > 100) return;
    if (msg.type === 'frame-chunk' && msg.chunk !== undefined && msg.chunkIndex !== undefined) {
      if (typeof msg.chunk !== 'string' || msg.chunk.length > CHUNK_SIZE ||
          !Number.isInteger(msg.chunkIndex) || !Number.isInteger(msg.totalChunks) ||
          !msg.totalChunks || msg.totalChunks > Math.ceil(MAX_FRAME_DATA_URL_LENGTH / CHUNK_SIZE) ||
          msg.chunkIndex < 0 || msg.chunkIndex >= msg.totalChunks) return;
      let item = this.incomingTransfers.get(msg.transferId);
      if (!item && this.incomingTransfers.size >= 24) return;
      if (!item) {
        item = {
          role: msg.role,
          frameIndex: msg.frameIndex,
          totalChunks: msg.totalChunks ?? 1,
          chunks: [],
        };
        this.incomingTransfers.set(msg.transferId, item);
      }
      if (item.totalChunks !== msg.totalChunks || item.frameIndex !== msg.frameIndex || item.role !== msg.role) return;
      item.chunks[msg.chunkIndex] = msg.chunk;
    } else if (msg.type === 'frame-complete') {
      const item = this.incomingTransfers.get(msg.transferId);
      if (item) {
        const dataUrl = item.chunks.join('');
        this.incomingTransfers.delete(msg.transferId);
        if (item.role === msg.role && item.frameIndex === msg.frameIndex && Object.keys(item.chunks).length === item.totalChunks &&
            dataUrl.length <= MAX_FRAME_DATA_URL_LENGTH && /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(dataUrl)) {
          this.receivedRoles.add(item.role);
          this.applyLocalSyncedFrame(item.role, item.frameIndex, dataUrl);
        }
      }
    }
  }

  private isOffererFor(peerRole: ParticipantRole): boolean {
    const myRole = this.state.role;
    if (!myRole || myRole === peerRole) return false;
    return PARTICIPANT_ROLES.indexOf(myRole) < PARTICIPANT_ROLES.indexOf(peerRole);
  }

  private async performOfferToPeer(peerRole: ParticipantRole, inPlace = false): Promise<void> {
    if (!this.isOffererFor(peerRole) || typeof RTCPeerConnection === 'undefined') return;

    const existing = this.peers.get(peerRole);
    const reuseConnected = Boolean(
      inPlace &&
        existing &&
        existing.connectionState === 'connected' &&
        existing.signalingState === 'stable'
    );

    let pc: RTCPeerConnection;
    const liveVideo = this.getLiveLocalVideoTrack();
    if (reuseConnected && existing) {
      pc = existing;
      if (liveVideo) this.peerHadInitialTrack.add(peerRole);
      await this.attachCameraTrack(pc);
      await this.attachMicrophoneToPeer(pc);
    } else {
      this.closePeer(peerRole, false, true);
      pc = this.ensurePeerConnection(peerRole);
      if (liveVideo) this.peerHadInitialTrack.add(peerRole);
      const streamList = this.localStream ? [this.localStream] : [];
      pc.addTransceiver(liveVideo ?? 'video', { direction: 'sendrecv', streams: streamList });
      pc.addTransceiver(this.microphoneTrack ?? 'audio', { direction: 'sendrecv', streams: streamList });
      const channel = pc.createDataChannel('momentos-duo-frames', { ordered: true });
      this.setupDataChannel(peerRole, channel);
      this.recomputePeerDerivedState();
    }

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (this.peers.get(peerRole) !== pc) return;
      this.lastOfferSentAt.set(peerRole, Date.now());
      this.sendWebRtcSignal(peerRole, {
        kind: 'offer',
        sdp: offer.sdp,
      });
    } catch {
      if (reuseConnected) {
        await this.performOfferToPeer(peerRole, false);
      } else if (this.peers.get(peerRole) === pc) {
        this.recomputePeerDerivedState();
      }
    }
  }

  private negotiateWithPeer(peerRole: ParticipantRole): void {
    this.enqueuePeerTask(peerRole, () => this.performOfferToPeer(peerRole));
  }

  public async startWebRtcNegotiation(): Promise<void> {
    const snap = this.state.snapshot;
    const myRole = this.state.role;
    if (!snap || !myRole || snap.mode !== 'duo') return;

    const connectedOthers = snap.participants.filter(
      (p) => p.connected && p.role !== myRole
    );
    for (const other of connectedOthers) {
      if (this.isOffererFor(other.role)) {
        this.negotiateWithPeer(other.role);
      } else {
        this.closePeer(other.role, true, true);
        this.sendWebRtcSignal(other.role, { kind: 'renegotiate' });
      }
    }
  }

  private reconcilePeersWithSnapshot(
    snapshot: AuthoritativeRoomSnapshot | null,
    requestFromOfferers = false
  ): void {
    const myRole = this.state.role;
    if (!snapshot || !myRole || snapshot.mode !== 'duo') {
      this.cleanupWebRtc();
      this.recomputePeerDerivedState({}, {}, {});
      return;
    }

    const connectedOthers = snapshot.participants.filter(
      (p) => p.connected && p.role !== myRole
    );
    const connectedRoleSet = new Set<ParticipantRole>(connectedOthers.map((p) => p.role));

    // 1. Prune peers that disconnected, left, or were replaced by a new participantId
    const trackedRoles = new Set<ParticipantRole>([
      ...this.peers.keys(),
      ...(Object.keys(this.state.remoteStreams) as ParticipantRole[]),
      ...(Object.keys(this.state.remoteAudioStreams) as ParticipantRole[]),
      ...(Object.keys(this.state.remotePreviews) as ParticipantRole[]),
      ...this.knownParticipantIds.keys(),
    ]);

    let prunedAny = false;
    for (const role of trackedRoles) {
      const currentParticipant = connectedOthers.find((p) => p.role === role);
      const prevId = this.knownParticipantIds.get(role);
      if (!connectedRoleSet.has(role) || (prevId && currentParticipant && prevId !== currentParticipant.participantId)) {
        this.closePeer(role, false, false);
        this.knownParticipantIds.delete(role);
        prunedAny = true;
      }
    }

    for (const p of connectedOthers) {
      this.knownParticipantIds.set(p.role, p.participantId);
    }

    if (prunedAny) {
      this.recomputePeerDerivedState(
        this.state.remoteStreams,
        this.state.remoteAudioStreams,
        this.state.remotePreviews
      );
    }

    // 2. Initiate WebRTC offers (or schedule fallback request on join/rejoin without colliding with offerer's room:snapshot offer)
    for (const other of connectedOthers) {
      if (this.isOffererFor(other.role)) {
        const existingPc = this.peers.get(other.role);
        if (
          !existingPc ||
          existingPc.connectionState === 'failed' ||
          existingPc.connectionState === 'closed' ||
          existingPc.connectionState === 'disconnected'
        ) {
          this.previewFallbackUntil = Math.max(this.previewFallbackUntil, Date.now() + 8000);
          this.negotiateWithPeer(other.role);
        }
      } else if (requestFromOfferers) {
        this.previewFallbackUntil = Math.max(this.previewFallbackUntil, Date.now() + 8000);
        const existingPc = this.peers.get(other.role);
        if (!existingPc || existingPc.connectionState !== 'connected') {
          this.clearJoinFallbackTimer(other.role);
          const roleToRequest = other.role;
          const timer = window.setTimeout(() => {
            this.peerJoinFallbackTimers.delete(roleToRequest);
            const currentPc = this.peers.get(roleToRequest);
            if (
              !currentPc ||
              currentPc.connectionState === 'failed' ||
              currentPc.connectionState === 'closed' ||
              currentPc.connectionState === 'disconnected'
            ) {
              this.sendWebRtcSignal(roleToRequest, { kind: 'renegotiate' });
            }
          }, 1100);
          this.peerJoinFallbackTimers.set(roleToRequest, timer);
        }
      }
    }
  }

  private sendWebRtcSignal(toRole: ParticipantRole, signal: WebRtcSignalPayload): void {
    const sent = this.sendWs({
      type: 'webrtc:signal',
      toRole,
      signal,
    });

    if (!sent && this.state.snapshot && this.state.role) {
      this.bc?.postMessage({
        type: 'bc:webrtc-signal',
        code: this.state.snapshot.code,
        fromRole: this.state.role,
        toRole,
        signal,
      });
    }
  }

  private handleIncomingWebRtcSignal(
    fromRole: ParticipantRole,
    signal: WebRtcSignalPayload,
    toRole?: ParticipantRole
  ): void {
    if (fromRole === this.state.role || !this.state.role) return;
    if (toRole && toRole !== this.state.role) return;
    if (typeof RTCPeerConnection === 'undefined') return;

    this.enqueuePeerTask(fromRole, async () => {
      const myRole = this.state.role;
      if (!myRole || fromRole === myRole) return;

      if (signal.kind === 'renegotiate') {
        if (this.isOffererFor(fromRole)) {
          const existingPc = this.peers.get(fromRole);
          const sentAgo = Date.now() - (this.lastOfferSentAt.get(fromRole) ?? 0);
          const sameLocalVideoState =
            this.peerHadInitialTrack.has(fromRole) === Boolean(this.getLiveLocalVideoTrack());
          // Avoid glare: if we literally just sent an offer with the same track state, wait for its answer.
          if (
            existingPc &&
            existingPc.signalingState === 'have-local-offer' &&
            sentAgo < 1200 &&
            sameLocalVideoState
          ) {
            return;
          }
          const canInPlace = Boolean(
            existingPc &&
              existingPc.connectionState === 'connected' &&
              existingPc.signalingState === 'stable'
          );
          await this.performOfferToPeer(fromRole, canInPlace);
        }
        return;
      }

      const senderIsOfferer = PARTICIPANT_ROLES.indexOf(fromRole) < PARTICIPANT_ROLES.indexOf(myRole);
      if ((signal.kind === 'offer' && !senderIsOfferer) || (signal.kind === 'answer' && senderIsOfferer)) {
        return;
      }

      if (signal.kind === 'offer') {
        this.clearJoinFallbackTimer(fromRole);
      }

      let pc = this.peers.get(fromRole);
      const canHandleOfferInPlace = Boolean(
        signal.kind === 'offer' &&
          pc &&
          pc.connectionState === 'connected' &&
          pc.signalingState === 'stable'
      );

      if (signal.kind === 'offer' && pc && !canHandleOfferInPlace) {
        this.closePeer(fromRole, false, true);
        pc = undefined;
      }

      pc = this.ensurePeerConnection(fromRole);
      try {
        if (signal.kind === 'offer' && signal.sdp) {
          this.recomputePeerDerivedState();
          try {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: signal.sdp }));
          } catch {
            // If in-place SDP failed (e.g. offerer created a brand-new PC), fall back to a clean PC once.
            if (!canHandleOfferInPlace) throw new Error('offer-sdp-failed');
            this.closePeer(fromRole, false, true);
            pc = this.ensurePeerConnection(fromRole);
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: signal.sdp }));
          }
          const liveVideo = this.getLiveLocalVideoTrack();
          if (liveVideo) this.peerHadInitialTrack.add(fromRole);
          for (const transceiver of pc.getTransceivers()) {
            transceiver.direction = 'sendrecv';
          }
          await this.attachCameraTrack(pc);
          await this.attachMicrophoneToPeer(pc);

          const pendingQueue = this.pendingIceByPeer.get(fromRole);
          if (pendingQueue && pendingQueue.length > 0) {
            const pending = pendingQueue.splice(0);
            for (const candidate of pending) {
              if (candidate.candidate) await pc.addIceCandidate(candidate).catch(() => {});
            }
          }

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (this.peers.get(fromRole) !== pc) return;
          this.sendWebRtcSignal(fromRole, {
            kind: 'answer',
            sdp: answer.sdp,
          });
        } else if (signal.kind === 'answer' && signal.sdp) {
          if (pc.signalingState !== 'have-local-offer') return;
          await pc.setRemoteDescription(
            new RTCSessionDescription({ type: 'answer', sdp: signal.sdp })
          );
          const pendingQueue = this.pendingIceByPeer.get(fromRole);
          if (pendingQueue && pendingQueue.length > 0) {
            const pending = pendingQueue.splice(0);
            for (const candidate of pending) {
              if (candidate.candidate) await pc.addIceCandidate(candidate).catch(() => {});
            }
          }
        } else if (signal.kind === 'ice' && signal.candidate) {
          const candidate = signal.candidate as RTCIceCandidateInit;
          if (!candidate.candidate) return;
          if (!pc.remoteDescription) {
            const queue = this.pendingIceByPeer.get(fromRole) ?? [];
            queue.push(candidate);
            this.pendingIceByPeer.set(fromRole, queue);
            return;
          }
          await pc.addIceCandidate(candidate).catch(() => {});
        }
      } catch {
        if (this.peers.get(fromRole) === pc) this.recomputePeerDerivedState();
      }
    });
  }

  private cleanupWebRtc(): void {
    for (const timer of this.disconnectTimers.values()) {
      window.clearTimeout(timer);
    }
    this.disconnectTimers.clear();
    for (const timer of this.peerJoinFallbackTimers.values()) {
      window.clearTimeout(timer);
    }
    this.peerJoinFallbackTimers.clear();
    this.lastOfferSentAt.clear();
    this.peerRefreshAttempts.clear();
    this.peerHadInitialTrack.clear();
    this.signalQueueByPeer.clear();
    for (const dc of this.dataChannels.values()) {
      try {
        dc.close();
      } catch {
        // ignore
      }
    }
    this.dataChannels.clear();
    for (const pc of this.peers.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    this.peers.clear();
    this.pendingIceByPeer.clear();
    this.knownParticipantIds.clear();
    this.incomingTransfers.clear();
  }

  public requestCountdown(takeNumber: number): void {
    const sent = this.sendWs({
      type: 'capture:request',
      takeNumber,
    });

    if (!sent) {
      if (this.state.role !== 'host') {
        this.patchState({
          lastError: 'Hanya Host yang boleh memulai aba-aba countdown foto.',
        });
        return;
      }
      const now = Date.now();
      const room = this.state.snapshot;
      const connectedRoles = room?.participants.filter((p) => p.connected).map((p) => p.role) ?? [];
      if (!this.bc || !room || room.countdown || connectedRoles.length < 2 || !connectedRoles.includes('host')) return;
      const pose = room.syncedFrames[takeNumber - 1];
      const prompt = room.retakePrompt;
      const allTaken = connectedRoles.every((r) => pose?.retakes?.[r] !== undefined);
      if (!pose || takeNumber > room.takeCount || (allTaken &&
          !(prompt?.status === 'approved' && prompt.frameId === takeNumber))) return;
      const countdown: ScheduledCountdown = {
        attemptId: `att-${now}`,
        takeNumber,
        retakeRole: prompt?.status === 'approved' && prompt.frameId === takeNumber ? prompt.requestedBy : undefined,
        startedAtServer: now,
        targetCaptureAtServer: now + 3000,
        durationMs: 3000,
      };
      this.acceptCountdown(countdown, { ...room, countdown, phase: 'countdown', participants: room.participants.map(p => ({ ...p, ready: false })) });
      if (this.state.snapshot) {
        this.bc?.postMessage({
          type: 'bc:countdown',
          code: this.state.snapshot.code,
          countdown,
        });
      }
    }
  }

  public syncCapturedFrame(frameIndex: number, dataUrl: string): void {
    if (!dataUrl || dataUrl.length > MAX_FRAME_DATA_URL_LENGTH) return;
    const role = this.state.role;
    const attemptId = this.state.lastScheduledCountdown?.attemptId;
    if (!role || !attemptId || !this.allowsFrame(role, frameIndex, attemptId)) return;
    this.receivedRoles.add(role);

    if (this.sendPeerFrame(role, frameIndex, attemptId, dataUrl)) {
      this.sendWs({ type: 'capture:frame-sync', attemptId, frameIndex });
      this.applyLocalSyncedFrame(role, frameIndex, dataUrl);
      return;
    }

    const sent = this.sendWs({ type: 'capture:frame-sync', attemptId, frameIndex, dataUrl });
    if (!sent && this.bc && this.state.snapshot) {
      this.applyLocalSyncedFrame(role, frameIndex, dataUrl);
      this.bc.postMessage({
        type: 'bc:frame-sync', attemptId, code: this.state.snapshot.code, role, frameIndex, dataUrl,
      });
    }
  }

  private sendPeerFrame(role: ParticipantRole, frameIndex: number, attemptId: string, dataUrl: string): boolean {
    const snapshot = this.state.snapshot;
    if (!snapshot) return false;
    const connectedOtherRoles = snapshot.participants
      .filter((p) => p.connected && p.role !== role)
      .map((p) => p.role);
    if (connectedOtherRoles.length === 0) return false;

    const channels: RTCDataChannel[] = [];
    for (const peerRole of connectedOtherRoles) {
      const ch = this.dataChannels.get(peerRole);
      if (!ch || ch.readyState !== 'open' || ch.bufferedAmount > 512 * 1024) {
        return false;
      }
      channels.push(ch);
    }

    try {
      const transferId = `${role}-${frameIndex}-${Date.now()}`;
      const totalChunks = Math.ceil(dataUrl.length / CHUNK_SIZE);
      for (let i = 0; i < totalChunks; i++) {
        const chunk = dataUrl.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        const chunkMsg = JSON.stringify({
          type: 'frame-chunk',
          attemptId,
          transferId,
          role,
          frameIndex,
          chunkIndex: i,
          totalChunks,
          chunk,
        } satisfies DataChannelChunkMessage);
        for (const ch of channels) ch.send(chunkMsg);
      }
      const doneMsg = JSON.stringify({
        type: 'frame-complete',
        attemptId,
        transferId,
        role,
        frameIndex,
      } satisfies DataChannelChunkMessage);
      for (const ch of channels) ch.send(doneMsg);
      return true;
    } catch {
      return false;
    }
  }

  private applyLocalSyncedFrame(role: ParticipantRole, frameIndex: number, dataUrl: string): void {
    if (!this.state.snapshot) return;
    const syncedFrames = this.state.snapshot.syncedFrames.map((f) => ({ ...f }));
    let entry = syncedFrames.find((f) => f.frameIndex === frameIndex);
    if (!entry) {
      entry = { frameIndex, updatedAt: Date.now() };
      syncedFrames.push(entry);
    }
    if (role === 'host') {
      entry.hostDataUrl = dataUrl;
    } else if (role === 'guest') {
      entry.guestDataUrl = dataUrl;
    } else if (role === 'guest2') {
      entry.guest2DataUrl = dataUrl;
    } else {
      entry.guest3DataUrl = dataUrl;
    }
    if (this.state.transport === 'broadcast-fallback') {
      entry.retakes = { ...entry.retakes, [role]: (entry.retakes?.[role] ?? -1) + 1 };
    }
    entry.updatedAt = Date.now();

    const connectedCount = this.state.snapshot.participants.filter((p) => p.connected).length;
    const next: AuthoritativeRoomSnapshot = {
      ...this.state.snapshot,
      version: this.state.snapshot.version + 1,
      syncedFrames,
      ...(this.bc && (this.state.snapshot.countdown?.retakeRole || this.receivedRoles.size >= Math.max(2, connectedCount))
        ? { countdown: null, phase: 'review' as const } : {}),
      retakePrompt: this.state.transport === 'broadcast-fallback' ? null : this.state.snapshot.retakePrompt,
    };
    this.patchState({ snapshot: next });
  }

  public requestRetake(frameId: number): void {
    const sent = this.sendWs({
      type: 'retake:request',
      frameId,
    });

    if (!sent && this.state.snapshot) {
      const role: ParticipantRole = this.state.role ?? 'guest';
      const approvedImmediate = role === 'host';
      const next: AuthoritativeRoomSnapshot = {
        ...this.state.snapshot,
        version: this.state.snapshot.version + 1,
        participants: this.state.snapshot.participants.map(p => approvedImmediate ? { ...p, ready: false } : p),
        retakePrompt: {
          requestId: `retake-${Date.now()}`,
          frameId,
          requestedBy: role,
          status: approvedImmediate ? 'approved' : 'pending',
        },
      };
      this.patchState({ snapshot: next });
      this.broadcastLocalSnapshot(next);
    }
  }

  public decideRetake(requestId: string, approved: boolean): void {
    const sent = this.sendWs({
      type: 'retake:decision',
      requestId,
      approved,
    });

    if (!sent && this.bc && this.state.role === 'host' && this.state.snapshot?.retakePrompt?.requestId === requestId) {
      const next: AuthoritativeRoomSnapshot = {
        ...this.state.snapshot,
        version: this.state.snapshot.version + 1,
        participants: this.state.snapshot.participants.map(p => approved ? { ...p, ready: false } : p),
        retakePrompt: {
          ...this.state.snapshot.retakePrompt,
          status: approved ? 'approved' : 'rejected',
        },
      };
      this.patchState({ snapshot: next });
      this.broadcastLocalSnapshot(next);
    }
  }

  // ============================================================================
  // TAHAP 6: COLLABORATIVE EDITOR & PERSONAL UNDO
  // ============================================================================
  public sendEditorOperation(
    kind:
      | 'toggle-sticker'
      | 'set-tint'
      | 'set-caption'
      | 'add-sticker'
      | 'update-sticker'
      | 'remove-sticker',
    payload: {
      stickerId?: string;
      value?: string;
      placedSticker?: PlacedSticker;
      instanceId?: string;
      patch?: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>;
    }
  ): void {
    const opId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const sent = this.sendWs({
      type: 'editor:operation',
      opId,
      kind,
      stickerId: payload.stickerId,
      value: payload.value,
      placedSticker: payload.placedSticker,
      instanceId: payload.instanceId,
      patch: payload.patch,
    });

    if (!sent && this.state.snapshot) {
      this.applyLocalEditorOperation(this.state.role ?? 'host', opId, kind, payload);
    }
  }

  public sendPersonalUndo(): void {
    const targetActor: ParticipantRole = this.state.role ?? 'host';
    const sent = this.sendWs({
      type: 'editor:personal-undo',
    });

    if (!sent && this.state.snapshot) {
      this.applyLocalPersonalUndo(targetActor);
    }
  }

  private applyLocalEditorOperation(
    actor: ParticipantRole,
    opId: string,
    kind:
      | 'toggle-sticker'
      | 'set-tint'
      | 'set-caption'
      | 'add-sticker'
      | 'update-sticker'
      | 'remove-sticker',
    payload: {
      stickerId?: string;
      value?: string;
      placedSticker?: PlacedSticker;
      instanceId?: string;
      patch?: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>;
    }
  ): void {
    if (!this.state.snapshot) return;
    const editor = this.state.snapshot.editorState;
    if (editor.pausedByDisconnect) return;

    const stickers = editor.stickers.map((s) => ({ ...s }));
    const placedStickers = (editor.placedStickers ?? []).map((ps) => ({ ...ps }));
    const history: EditorOperation[] = [...editor.history];
    let stripTint = editor.stripTint;
    let caption = editor.caption;
    const now = Date.now();

    if (kind === 'toggle-sticker' && payload.stickerId) {
      const stk = stickers.find((s) => s.id === payload.stickerId);
      if (!stk) return;
      const prevActive = stk.active;
      stk.active = !prevActive;
      stk.owner = actor;
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'toggle-sticker',
        stickerId: stk.id,
        prevActive,
        nextActive: stk.active,
      });
    } else if (kind === 'add-sticker' && payload.placedSticker) {
      const item: PlacedSticker = { ...payload.placedSticker, owner: actor };
      placedStickers.push(item);
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'add-sticker',
        instanceId: item.instanceId,
        placedSticker: { ...item },
      });
    } else if (kind === 'update-sticker' && payload.instanceId && payload.patch) {
      const target = placedStickers.find((ps) => ps.instanceId === payload.instanceId);
      if (!target) return;
      const prevStickerState: PlacedSticker = { ...target };
      if (typeof payload.patch.xPct === 'number') target.xPct = payload.patch.xPct;
      if (typeof payload.patch.yPct === 'number') target.yPct = payload.patch.yPct;
      if (typeof payload.patch.scale === 'number') target.scale = payload.patch.scale;
      if (typeof payload.patch.rotation === 'number') target.rotation = payload.patch.rotation;
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'update-sticker',
        instanceId: target.instanceId,
        prevStickerState,
        placedSticker: { ...target },
      });
    } else if (kind === 'remove-sticker' && payload.instanceId) {
      const idx = placedStickers.findIndex((ps) => ps.instanceId === payload.instanceId);
      if (idx === -1) return;
      const [removed] = placedStickers.splice(idx, 1);
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'remove-sticker',
        instanceId: removed.instanceId,
        prevStickerState: { ...removed },
      });
    } else if (kind === 'set-tint' && typeof payload.value === 'string') {
      const prevValue = stripTint;
      stripTint = payload.value;
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'set-tint',
        prevValue,
        nextValue: payload.value,
      });
    } else if (kind === 'set-caption' && typeof payload.value === 'string') {
      const prevValue = caption;
      caption = payload.value;
      history.push({
        opId,
        actor,
        timestamp: now,
        kind: 'set-caption',
        prevValue,
        nextValue: payload.value,
      });
    }

    const next: AuthoritativeRoomSnapshot = {
      ...this.state.snapshot,
      version: this.state.snapshot.version + 1,
      editorState: {
        ...editor,
        editorVersion: editor.editorVersion + 1,
        stripTint,
        caption,
        stickers,
        placedStickers,
        history,
        lastActor: actor,
      },
    };
    this.patchState({ snapshot: next });
    this.broadcastLocalSnapshot(next);
  }

  private applyLocalPersonalUndo(targetActor: ParticipantRole): void {
    if (!this.state.snapshot) return;
    const editor = this.state.snapshot.editorState;
    if (editor.pausedByDisconnect) return;

    const history = [...editor.history];
    const stickers = editor.stickers.map((s) => ({ ...s }));
    const placedStickers = (editor.placedStickers ?? []).map((ps) => ({ ...ps }));
    let stripTint = editor.stripTint;
    let caption = editor.caption;
    let layout = this.state.snapshot.layout;

    let reverted = false;
    for (let i = history.length - 1; i >= 0; i--) {
      const op = history[i];
      if (op.actor !== targetActor) continue;
      history.splice(i, 1);
      if (op.kind === 'toggle-sticker' && op.stickerId) {
        const stk = stickers.find((s) => s.id === op.stickerId);
        if (stk && typeof op.prevActive === 'boolean') {
          stk.active = op.prevActive;
        }
      } else if (op.kind === 'add-sticker' && op.instanceId) {
        const idx = placedStickers.findIndex((ps) => ps.instanceId === op.instanceId);
        if (idx >= 0) placedStickers.splice(idx, 1);
      } else if (op.kind === 'update-sticker' && op.prevStickerState) {
        const target = placedStickers.find(
          (ps) => ps.instanceId === op.prevStickerState?.instanceId
        );
        if (target) Object.assign(target, op.prevStickerState);
      } else if (op.kind === 'remove-sticker' && op.prevStickerState) {
        placedStickers.push({ ...op.prevStickerState });
      } else if (op.kind === 'set-tint' && typeof op.prevValue === 'string') {
        stripTint = op.prevValue;
      } else if (op.kind === 'set-caption' && typeof op.prevValue === 'string') {
        caption = op.prevValue;
      } else if (op.kind === 'set-layout' && typeof op.prevValue === 'string') {
        layout = op.prevValue as TemplateLayoutId;
      }
      reverted = true;
      break;
    }

    if (!reverted) {
      let removedPlaced = false;
      for (let j = placedStickers.length - 1; j >= 0; j--) {
        if (placedStickers[j].owner === targetActor) {
          placedStickers.splice(j, 1);
          removedPlaced = true;
          break;
        }
      }
      if (!removedPlaced) {
        for (const stk of stickers) {
          if (stk.owner === targetActor && stk.active) {
            stk.active = false;
          }
        }
      }
    }

    const next: AuthoritativeRoomSnapshot = {
      ...this.state.snapshot,
      version: this.state.snapshot.version + 1,
      layout,
      editorState: {
        ...editor,
        editorVersion: editor.editorVersion + 1,
        stripTint,
        caption,
        stickers,
        placedStickers,
        history,
        lastActor: targetActor,
      },
    };
    this.patchState({ snapshot: next });
    this.broadcastLocalSnapshot(next);
  }

  private broadcastLocalSnapshot(snapshot: AuthoritativeRoomSnapshot) {
    this.bc?.postMessage({ type: 'bc:snapshot', snapshot: {
      ...snapshot, syncedFrames: snapshot.syncedFrames.map(({ frameIndex, updatedAt, retakes }) => ({ frameIndex, updatedAt, retakes })),
    } });
  }

  private mergeMedia(snapshot: AuthoritativeRoomSnapshot): AuthoritativeRoomSnapshot {
    const prior = this.state.snapshot;
    if (prior?.code !== snapshot.code) return snapshot;
    return { ...snapshot, syncedFrames: snapshot.syncedFrames.map(frame => {
      const cached = prior.syncedFrames.find(f => f.frameIndex === frame.frameIndex);
      return {
        ...frame,
        hostDataUrl: cached?.hostDataUrl,
        guestDataUrl: cached?.guestDataUrl,
        guest2DataUrl: cached?.guest2DataUrl,
        guest3DataUrl: cached?.guest3DataUrl,
      };
    }) };
  }

  private handleServerMessage(msg: ServerToClientMessage): void {
    switch (msg.type) {
      case 'frame:media':
        this.receivedRoles.add(msg.role);
        this.applyLocalSyncedFrame(msg.role, msg.frameIndex, msg.dataUrl);
        break;
      case 'peer:preview': {
        if (msg.fromRole !== this.state.role) {
          this.patchState({
            remotePreviews: {
              ...this.state.remotePreviews,
              [msg.fromRole]: msg.dataUrl,
            },
          });
        }
        break;
      }
      case 'room:notice': {
        this.pushNotice({
          kind: msg.kind,
          role: msg.role,
          displayName: msg.displayName,
          message: msg.message,
        });
        break;
      }
      case 'room:ready': {
        const room = this.state.snapshot;
        if (room?.code === msg.code) {
          const nextSnap = {
            ...room,
            participants: msg.participants,
            phase: msg.phase,
            version: msg.version,
          };
          this.patchState({ snapshot: nextSnap });
          this.reconcilePeersWithSnapshot(nextSnap);
        }
        break;
      }
      case 'room:turn': {
        this.turnServer = { urls: msg.urls, username: msg.username, credential: msg.credential };
        this.patchState({ turnAvailable: true });
        break;
      }
      case 'room:joined': {
        this.receivedRoles.clear();
        this.incomingTransfers.clear();
        this.bc?.close();
        this.bc = null;
        this.cleanupWebRtc();
        this.saveSession({
          code: msg.code,
          rejoinToken: msg.rejoinToken,
          role: msg.role,
        });
        const merged = this.mergeMedia(msg.snapshot);
        this.patchState({
          role: msg.role,
          participantId: msg.participantId,
          rejoinToken: msg.rejoinToken,
          snapshot: merged,
          lastScheduledCountdown: null,
          lastError: null,
          remoteStreams: {},
          remoteAudioStreams: {},
          remotePreviews: {},
          peerStates: {},
          remoteStream: null,
          remoteAudioStream: null,
        });
        this.reconcilePeersWithSnapshot(merged, true);
        break;
      }
      case 'room:snapshot': {
        if (msg.snapshot.phase === 'ended') {
          this.resetRoomSession('Sesi telah berakhir karena Host keluar dari room.');
          break;
        }
        const merged = this.mergeMedia(msg.snapshot);
        this.patchState({
          snapshot: merged,
          ...(msg.snapshot.connectionState !== 'connected' || (!msg.snapshot.countdown && msg.snapshot.phase !== 'review')
            ? { lastScheduledCountdown: null } : {}),
          lastError: null,
        });
        this.reconcilePeersWithSnapshot(merged);
        break;
      }
      case 'clock:pong': {
        const now = Date.now();
        const rtt = Math.max(0, now - msg.clientSentAt);
        const estimatedServerNow = msg.serverSentAt + Math.round(rtt / 2);
        const offset = estimatedServerNow - now;
        this.patchState({
          rttMs: rtt,
          clockOffsetMs: offset,
        });
        break;
      }
      case 'capture:scheduled': {
        this.acceptCountdown(msg.countdown, this.mergeMedia(msg.snapshot));
        break;
      }
      case 'webrtc:signal': {
        void this.handleIncomingWebRtcSignal(msg.fromRole, msg.signal, msg.toRole);
        break;
      }
      case 'room:error': {
        this.patchState({
          lastError: msg.message,
        });
        break;
      }
    }
  }

  private handleBroadcastMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const data = raw as Record<string, unknown>;

    if (
      data.type === 'bc:join-request' &&
      this.state.role === 'host' &&
      this.state.snapshot
    ) {
      const code = String(data.code ?? '');
      if (code !== this.state.snapshot.code || this.state.snapshot.mode !== 'duo') return;

      const maxParticipants: RoomCapacity = this.state.snapshot.maxParticipants ?? 2;
      const connectedCount = this.state.snapshot.participants.filter((p) => p.connected).length;
      if (connectedCount >= maxParticipants) {
        this.bc?.postMessage({
          type: 'bc:error',
          code,
          message:
            maxParticipants === 4
              ? 'Room Squad penuh (maksimal 4 peserta: 1 Host + 3 Guest).'
              : 'Room penuh (maksimal 2 peserta: 1 Host + 1 Guest).',
        });
        return;
      }

      const allowedRoles: readonly ParticipantRole[] =
        maxParticipants === 4 ? (['guest', 'guest2', 'guest3'] as const) : (['guest'] as const);
      let assignedRole: ParticipantRole | null = null;
      let existingSlot = undefined;
      for (const candidate of allowedRoles) {
        const found = this.state.snapshot.participants.find((p) => p.role === candidate);
        if (!found || !found.connected) {
          assignedRole = candidate;
          existingSlot = found;
          break;
        }
      }
      if (!assignedRole) return;

      const now = Date.now();
      const guestId = existingSlot?.participantId ?? `${assignedRole}-${now}`;
      const guestToken = `tok-${assignedRole}-${now}`;
      const label = getParticipantRoleLabel(assignedRole, maxParticipants);
      const participants = existingSlot
        ? this.state.snapshot.participants.map((p) =>
            p.role === assignedRole
              ? {
                  ...p,
                  displayName: String(data.displayName || p.displayName || label),
                  connected: true,
                  ready: false,
                  lastSeenAt: now,
                  rejoinExpiresAt: null,
                }
              : p
          )
        : [
            ...this.state.snapshot.participants,
            {
              participantId: guestId,
              role: assignedRole,
              displayName: String(data.displayName || label),
              connected: true,
              ready: false,
              lastSeenAt: now,
              rejoinExpiresAt: null,
            },
          ];
      const updated: AuthoritativeRoomSnapshot = {
        ...this.state.snapshot,
        version: this.state.snapshot.version + 1,
        connectionState: 'connected',
        phase: 'setup',
        participants,
      };

      this.patchState({ snapshot: updated, lastError: null });
      const joinNotice = {
        kind: 'join' as const,
        role: assignedRole,
        displayName: label,
        message: `${label} bergabung ke room.`,
      };
      this.pushNotice(joinNotice);
      this.bc?.postMessage({
        type: 'bc:joined-guest',
        code,
        role: assignedRole,
        participantId: guestId,
        rejoinToken: guestToken,
        snapshot: updated,
      });
      this.bc?.postMessage({ type: 'bc:snapshot', snapshot: updated });
      this.bc?.postMessage({ type: 'bc:notice', code, ...joinNotice });
      this.reconcilePeersWithSnapshot(updated);
    } else if (
      data.type === 'bc:leave' &&
      this.state.role === 'host' &&
      this.state.snapshot &&
      data.code === this.state.snapshot.code
    ) {
      const leftRole = data.role as ParticipantRole;
      if (!leftRole || leftRole === 'host') return;
      const now = Date.now();
      const maxParticipants = this.state.snapshot.maxParticipants ?? 2;
      const participants = this.state.snapshot.participants.map((p) =>
        p.role === leftRole
          ? { ...p, connected: false, ready: false, lastSeenAt: now, rejoinExpiresAt: now + 5 * 60 * 1000 }
          : p
      );
      const anyConnectedGuest = participants.some((p) => p.role !== 'host' && p.connected);
      const updated: AuthoritativeRoomSnapshot = {
        ...this.state.snapshot,
        version: this.state.snapshot.version + 1,
        connectionState: anyConnectedGuest ? 'connected' : 'reconnecting',
        countdown: null,
        participants,
      };
      this.patchState({ snapshot: updated });
      this.reconcilePeersWithSnapshot(updated);
      this.broadcastLocalSnapshot(updated);
      const label = getParticipantRoleLabel(leftRole, maxParticipants);
      const leaveNotice = {
        kind: 'leave' as const,
        role: leftRole,
        displayName: label,
        message: `${label} keluar dari room.`,
      };
      this.pushNotice(leaveNotice);
      this.bc?.postMessage({ type: 'bc:notice', code: updated.code, ...leaveNotice });
    } else if (
      data.type === 'bc:notice' &&
      this.state.snapshot &&
      data.code === this.state.snapshot.code
    ) {
      if (data.role !== this.state.role || data.kind === 'capacity') {
        this.pushNotice({
          kind: data.kind as 'join' | 'leave' | 'capacity',
          role: data.role as ParticipantRole,
          displayName: String(data.displayName ?? 'Guest'),
          message: String(data.message ?? ''),
        });
      }
    } else if (data.type === 'bc:guest-accessory' && this.state.role === 'host' &&
        this.state.snapshot?.mode === 'duo' && this.state.snapshot.code === data.code &&
        isCameraAccessoryId(data.accessoryId) && typeof data.flipbook === 'boolean') {
      const targetRole = (PARTICIPANT_ROLES.includes(data.role as ParticipantRole) ? data.role : 'guest') as ParticipantRole;
      if (!this.state.snapshot.participants.some((p) => p.role === targetRole && p.connected)) return;
      const accessory = { role: targetRole, id: data.accessoryId };
      this.syncConfig(data.flipbook ? { flipbookAccessory: accessory } : { classicCameraEffect: { accessory } });
    } else if (data.type === 'bc:joined-guest' && !this.state.role) {
      const snapshot = data.snapshot as AuthoritativeRoomSnapshot;
      const code = String(data.code);
      const rejoinToken = String(data.rejoinToken);
      const participantId = String(data.participantId);
      const assignedRole = (PARTICIPANT_ROLES.includes(data.role as ParticipantRole) ? data.role : 'guest') as ParticipantRole;
      this.saveSession({ code, rejoinToken, role: assignedRole });
      this.patchState({
        role: assignedRole,
        participantId,
        rejoinToken,
        snapshot,
        lastError: null,
      });
      this.reconcilePeersWithSnapshot(snapshot, true);
    } else if (data.type === 'bc:preview' && this.state.snapshot && data.code === this.state.snapshot.code) {
      const fromRole = data.fromRole as ParticipantRole;
      if (fromRole && fromRole !== this.state.role && typeof data.dataUrl === 'string') {
        this.patchState({
          remotePreviews: {
            ...this.state.remotePreviews,
            [fromRole]: data.dataUrl,
          },
        });
      }
    } else if (data.type === 'bc:snapshot' && this.state.snapshot) {
      const incoming = data.snapshot as AuthoritativeRoomSnapshot;
      if (incoming.code === this.state.snapshot.code) {
        if (incoming.phase === 'ended') {
          this.resetRoomSession('Sesi telah berakhir karena Host keluar dari room.');
          return;
        }
        const merged = this.mergeMedia(incoming);
        this.patchState({ snapshot: merged, lastError: null });
        this.reconcilePeersWithSnapshot(merged);
      }
    } else if (data.type === 'bc:countdown' && this.state.snapshot) {
      if (data.code === this.state.snapshot.code) {
        const room = this.state.snapshot;
        if (this.state.role === 'host' || !room.participants.some((p) => p.role === 'host' && p.connected) || room.countdown) return;
        const countdown = data.countdown as ScheduledCountdown;
        this.acceptCountdown(countdown, { ...room, countdown, phase: 'countdown', participants: room.participants.map(p => ({ ...p, ready: false })) });
      }
    } else if (data.type === 'bc:webrtc-signal' && this.state.snapshot) {
      if (data.code === this.state.snapshot.code) {
        void this.handleIncomingWebRtcSignal(
          data.fromRole as ParticipantRole,
          data.signal as WebRtcSignalPayload,
          data.toRole as ParticipantRole | undefined
        );
      }
    } else if (data.type === 'bc:frame-sync' && this.state.snapshot) {
      if (data.code === this.state.snapshot.code && data.role !== this.state.role &&
          this.allowsFrame(data.role as ParticipantRole, Number(data.frameIndex), String(data.attemptId))) {
        this.receivedRoles.add(data.role as ParticipantRole);
        this.applyLocalSyncedFrame(
          data.role as ParticipantRole,
          Number(data.frameIndex),
          String(data.dataUrl)
        );
      }
    } else if (data.type === 'bc:error' && !this.state.role) {
      this.patchState({
        lastError: String(data.message ?? 'Gagal bergabung ke room.'),
      });
    }
  }
}

export const realtimeClient = new MomentosRealtimeClient();
