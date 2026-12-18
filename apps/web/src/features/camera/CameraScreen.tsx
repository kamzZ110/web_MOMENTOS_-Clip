import { ClassicProgress } from '../../components/StudioProgress';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PHOTO_FILTER_PRESETS,
  DEFAULT_CLASSIC_CAMERA_EFFECTS,
  PARTICIPANT_ROLES,
  getParticipantRoleLabel,
  updateClassicCameraEffects,
  type BoothMode,
  type CameraAccessoryId,
  type CapturedFrame,
  type ClassicCameraEffectChange,
  type ParticipantRole,
  type PhotoFilterId,
  type RoomCapacity,
  type ScreenId,
  type TemplateLayoutId,
} from '@momentos/shared';
import {
  captureVideoFrameToDataUrl,
  classicFrameSize,
  createSimulatedPoseDataUrl,
  drawClassicPhotoEffects,
  getCssFilterById,
  listVideoInputDevices,
  startCameraStream,
  stopCameraStream,
} from '../../lib/mediaEngine';
import {
  realtimeClient,
  type RealtimeClientState,
} from '../../lib/realtimeClient';
import { classicSlotCameraBox, hasCameraFrame } from '../../lib/cameraAccessories';
import { prefersReducedMotion } from '../../lib/trackingFilters';
import { CameraChoice } from '../flipbook/CameraChoice';
import { CameraAccessoryRail } from '../flipbook/CameraAccessoryPanel';
import { DuoVoiceControls } from '../../components/DuoVoiceControls';
import { useFaceAccessoryTracking } from '../flipbook/useFaceAccessoryTracking';

interface CameraScreenProps {
  mode: BoothMode;
  roomCapacity?: RoomCapacity;
  onChangeRoomCapacity?: (capacity: RoomCapacity) => void;
  isNight?: boolean;
  takeCount: number;
  onChangeTakeCount: (count: number) => void;
  selectedFilter: PhotoFilterId;
  onChangeFilter: (filter: PhotoFilterId) => void;
  layout?: TemplateLayoutId;
  onChangeLayout?: (layout: TemplateLayoutId) => void;
  frames: CapturedFrame[];
  canOpenResults: boolean;
  initialPose?: number;
  onCaptureFrame: (
    frameIndex: number,
    dataUrl: string,
    targetRole?: ParticipantRole
  ) => void;
  realtimeState?: RealtimeClientState;
  onNavigate: (screen: ScreenId) => void;
}

const SLOT_PLACEHOLDER_BG: Record<ParticipantRole, string> = {
  host: '#F5F0E8',
  guest: '#EFE9DF',
  guest2: '#EAE4DA',
  guest3: '#F7F3EC',
};

const SLOT_PLACEHOLDER_EMOJI: Record<ParticipantRole, string> = {
  host: '😊✌️',
  guest: '😄🫶',
  guest2: '🥳✨',
  guest3: '😎🌸',
};

function getFramePhotoForRole(frame: CapturedFrame | undefined, role: ParticipantRole): string | undefined {
  if (!frame) return undefined;
  if (role === 'host') return frame.imageDataUrl;
  if (role === 'guest') return frame.guestImageDataUrl;
  if (role === 'guest2') return frame.guest2ImageDataUrl;
  return frame.guest3ImageDataUrl;
}

const RemoteSlotVideo: React.FC<{
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  label: string;
  filterCss: string;
  visible: boolean;
  onActiveChange: (active: boolean) => void;
}> = ({ videoRef, stream, label, filterCss, visible, onActiveChange }) => {
  const callbackRef = useRef(onActiveChange);
  callbackRef.current = onActiveChange;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream) {
      if (el) el.srcObject = null;
      callbackRef.current(false);
      return;
    }

    el.srcObject = stream;
    const track = stream.getVideoTracks()[0] ?? null;

    const checkLive = () => {
      if (el.paused && el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        void el.play().catch(() => {});
      }
      const hasDecodedFrame =
        !el.paused &&
        el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        el.videoWidth > 0 &&
        el.videoHeight > 0 &&
        (!track || (track.readyState === 'live' && !track.muted));
      callbackRef.current(hasDecodedFrame);
    };

    const tryPlay = () => {
      void el.play().then(checkLive).catch(() => checkLive());
    };

    const handleUnmute = () => {
      tryPlay();
      checkLive();
    };
    const handleMuteOrEnd = () => {
      checkLive();
    };

    el.addEventListener('loadedmetadata', tryPlay);
    el.addEventListener('loadeddata', checkLive);
    el.addEventListener('playing', checkLive);
    el.addEventListener('resize', checkLive);
    el.addEventListener('timeupdate', checkLive);
    track?.addEventListener('unmute', handleUnmute);
    track?.addEventListener('mute', handleMuteOrEnd);
    track?.addEventListener('ended', handleMuteOrEnd);

    tryPlay();
    const poll = window.setInterval(checkLive, 600);

    return () => {
      window.clearInterval(poll);
      el.removeEventListener('loadedmetadata', tryPlay);
      el.removeEventListener('loadeddata', checkLive);
      el.removeEventListener('playing', checkLive);
      el.removeEventListener('resize', checkLive);
      el.removeEventListener('timeupdate', checkLive);
      track?.removeEventListener('unmute', handleUnmute);
      track?.removeEventListener('mute', handleMuteOrEnd);
      track?.removeEventListener('ended', handleMuteOrEnd);
      if (el.srcObject === stream) el.srcObject = null;
      callbackRef.current(false);
    };
  }, [stream, videoRef]);

  return (
    <video
      ref={videoRef}
      aria-label={`Kamera ${label}`}
      autoPlay
      playsInline
      muted
      style={{
        filter: filterCss,
        opacity: visible ? 1 : 0,
        pointerEvents: 'none',
        transition: 'filter 0.2s ease, opacity 0.18s ease',
      }}
    />
  );
};

export const CameraScreen: React.FC<CameraScreenProps> = ({
  mode,
  roomCapacity: roomCapacityProp = 2,
  onChangeRoomCapacity,
  isNight = false,
  takeCount,
  onChangeTakeCount,
  selectedFilter,
  onChangeFilter,
  frames,
  canOpenResults,
  initialPose = 0,
  onCaptureFrame,
  realtimeState,
  onNavigate,
}) => {
  const [useSimulation, setUseSimulation] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [mirror, setMirror] = useState<boolean>(true);
  const [countdownSec, setCountdownSec] = useState<3 | 5>(3);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flashActive, setFlashActive] = useState(false);
  const [currentShot, setCurrentShot] = useState(initialPose);
  const [isAutoBursting, setIsAutoBursting] = useState(false);
  const [soloAccessory, setSoloAccessory] = useState<CameraAccessoryId>('none');
  const [localDuoEffects, setLocalDuoEffects] = useState(DEFAULT_CLASSIC_CAMERA_EFFECTS);
  const [copiedType, setCopiedType] = useState<'none' | 'code' | 'link'>('none');
  const [cameraRestartNonce, setCameraRestartNonce] = useState(0);
  const [liveWebRtcByRole, setLiveWebRtcByRole] = useState<Partial<Record<ParticipantRole, boolean>>>({});
  const [customPoseInput, setCustomPoseInput] = useState<string>(
    takeCount > 4 || takeCount === 1 ? String(takeCount) : '6'
  );
  const [isCustomPoseActive, setIsCustomPoseActive] = useState<boolean>(
    takeCount > 4 || takeCount === 1
  );

  useEffect(() => {
    setCurrentShot((prev) => (prev >= takeCount ? 0 : prev));
    if (takeCount > 4 || takeCount === 1) {
      setCustomPoseInput(String(takeCount));
      setIsCustomPoseActive(true);
    }
  }, [takeCount]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRefA = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRefB = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRefC = useRef<HTMLVideoElement | null>(null);
  const effectsCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastHandledAttemptRef = useRef<string | null>(null);

  const activeFilterCss = getCssFilterById(selectedFilter);
  const isDuo = mode === 'duo';
  const liveSnapshot = realtimeState?.snapshot;
  const roomCapacity: RoomCapacity = isDuo
    ? (liveSnapshot?.maxParticipants ?? roomCapacityProp ?? 2)
    : 2;
  const isSquad = isDuo && roomCapacity === 4;
  const frameSize = classicFrameSize(mode, roomCapacity);
  const activeRole: ParticipantRole = isDuo ? realtimeState?.role ?? 'host' : 'host';
  const canSetDuoEffects = activeRole === 'host';
  const activeDuoEffects = liveSnapshot?.mode === 'duo'
    ? liveSnapshot.classicCameraEffects ?? DEFAULT_CLASSIC_CAMERA_EFFECTS
    : localDuoEffects;

  // Compute canonical ordered slots so switching Duo (2) <-> Squad (4) NEVER breaks layout
  const visibleSlots: readonly ParticipantRole[] = useMemo(() => {
    if (!isDuo) return ['host'] as const;
    if (roomCapacity === 4) return PARTICIPANT_ROLES;
    const connectedGuestRole =
      activeRole !== 'host'
        ? activeRole
        : liveSnapshot?.participants.find((p) => p.role !== 'host' && p.connected)?.role ?? 'guest';
    return ['host', connectedGuestRole] as const;
  }, [isDuo, roomCapacity, activeRole, liveSnapshot?.participants]);

  const otherRoles = useMemo(
    () => visibleSlots.filter((r) => r !== activeRole),
    [visibleSlots, activeRole]
  );

  const remoteStreamsMap = realtimeState?.remoteStreams ?? {};
  const getRemoteStreamForRole = (role: ParticipantRole): MediaStream | null => {
    if (remoteStreamsMap[role]) return remoteStreamsMap[role] ?? null;
    // Fallback for legacy single remoteStream in 2-person rooms
    if (roomCapacity === 2 && role !== activeRole && realtimeState?.remoteStream) {
      return realtimeState.remoteStream;
    }
    return null;
  };

  const remoteRoleA = otherRoles[0];
  const remoteRoleB = otherRoles[1];
  const remoteRoleC = otherRoles[2];

  const remoteStreamA = remoteRoleA ? getRemoteStreamForRole(remoteRoleA) : null;
  const remoteStreamB = remoteRoleB ? getRemoteStreamForRole(remoteRoleB) : null;
  const remoteStreamC = remoteRoleC ? getRemoteStreamForRole(remoteRoleC) : null;

  const localAccessory = isDuo
    ? activeDuoEffects.accessories[activeRole] ?? 'none'
    : soloAccessory;
  const remoteAccA = remoteRoleA ? activeDuoEffects.accessories[remoteRoleA] ?? 'none' : 'none';
  const remoteAccB = remoteRoleB ? activeDuoEffects.accessories[remoteRoleB] ?? 'none' : 'none';
  const remoteAccC = remoteRoleC ? activeDuoEffects.accessories[remoteRoleC] ?? 'none' : 'none';

  const busy = countdown !== null || isAutoBursting;
  const canTrack = !useSimulation;

  const localTracking = useFaceAccessoryTracking(videoRef, canTrack && localAccessory !== 'none');
  const remoteTrackA = useFaceAccessoryTracking(
    remoteVideoRefA,
    Boolean(remoteStreamA) && remoteAccA !== 'none',
    remoteStreamA
  );
  const remoteTrackB = useFaceAccessoryTracking(
    remoteVideoRefB,
    Boolean(remoteStreamB) && remoteAccB !== 'none',
    remoteStreamB
  );
  const remoteTrackC = useFaceAccessoryTracking(
    remoteVideoRefC,
    Boolean(remoteStreamC) && remoteAccC !== 'none',
    remoteStreamC
  );

  const waitingForAccessory =
    canTrack && localAccessory !== 'none' && localTracking.status === 'loading';

  const showCameraEffects =
    (canTrack && localAccessory !== 'none') ||
    (Boolean(remoteStreamA) && remoteAccA !== 'none') ||
    (Boolean(remoteStreamB) && remoteAccB !== 'none') ||
    (Boolean(remoteStreamC) && remoteAccC !== 'none');

  const roomCode = liveSnapshot?.code ?? '';
  const connectedParticipants = liveSnapshot?.participants.filter((p) => p.connected) ?? [];
  const connectedCount = connectedParticipants.length;
  const connectedRoleSet = new Set<ParticipantRole>(connectedParticipants.map((p) => p.role));
  const readyToSnapRoom =
    connectedRoleSet.has('host') && connectedParticipants.some((p) => p.role !== 'host');

  const prompt = liveSnapshot?.retakePrompt;
  const photo = frames[currentShot];
  const myPhoto = isDuo ? getFramePhotoForRole(photo, activeRole) : photo?.imageDataUrl;
  const retakesLeft = Math.max(0, 3 - (photo?.retakeCount ?? 0));
  const approved = isDuo && prompt?.status === 'approved' && prompt.frameId === currentShot + 1;

  const isCurrentPoseComplete = useMemo(() => {
    if (!photo?.imageDataUrl) return false;
    if (!isDuo) return true;
    const activeGuestRoles = connectedParticipants
      .map((p) => p.role)
      .filter((r) => r !== 'host');
    if (activeGuestRoles.length === 0) {
      return Boolean(
        photo.guestImageDataUrl || photo.guest2ImageDataUrl || photo.guest3ImageDataUrl
      );
    }
    return activeGuestRoles.every((r) => Boolean(getFramePhotoForRole(photo, r)));
  }, [photo, isDuo, connectedParticipants]);

  useEffect(() => {
    if (isDuo && prompt && prompt.status !== 'rejected') setCurrentShot(prompt.frameId - 1);
  }, [isDuo, prompt?.requestId, prompt?.status]);

  const applyDuoEffect = (change: ClassicCameraEffectChange) => {
    if (!canSetDuoEffects && (change.overlay !== undefined || change.accessory?.role !== activeRole)) return;
    if (liveSnapshot?.mode === 'duo') realtimeClient.syncConfig({ classicCameraEffect: change });
    else setLocalDuoEffects((current) => updateClassicCameraEffects(current, change));
  };

  const handleSwitchCapacity = (nextCap: RoomCapacity) => {
    if (!isDuo || activeRole !== 'host' || busy || nextCap === roomCapacity) return;
    if (onChangeRoomCapacity) {
      onChangeRoomCapacity(nextCap);
    } else {
      realtimeClient.syncConfig({ maxParticipants: nextCap });
    }
  };

  const handleLeaveOrSwitchMode = () => {
    if (isDuo && liveSnapshot) {
      realtimeClient.leaveRoom();
    }
    onNavigate('room');
  };

  const shareInviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?room=${roomCode}`
      : `?room=${roomCode}`;

  useEffect(() => {
    let active = true;

    const initCamera = async () => {
      if (useSimulation) {
        stopCameraStream(streamRef.current);
        streamRef.current = null;
        realtimeClient.attachLocalStream(null);
        return;
      }

      try {
        setCameraError(null);
        stopCameraStream(streamRef.current);
        const stream = await startCameraStream(selectedDeviceId || undefined);
        if (!active) {
          stopCameraStream(stream);
          return;
        }
        streamRef.current = stream;
        const primaryVideoTrack = stream.getVideoTracks()[0];
        if (primaryVideoTrack) {
          primaryVideoTrack.onended = () => {
            if (active && streamRef.current === stream) {
              setCameraRestartNonce((n) => n + 1);
            }
          };
        }
        if (isDuo) realtimeClient.attachLocalStream(stream);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        const list = await listVideoInputDevices();
        if (active) {
          setDevices(list);
          const activeDeviceId = primaryVideoTrack?.getSettings?.().deviceId;
          if (!selectedDeviceId && activeDeviceId && list.some((d) => d.deviceId === activeDeviceId)) {
            setSelectedDeviceId(activeDeviceId);
          }
        }
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Kamera tidak tersedia — memakai preview simulasi.';
        setCameraError(msg);
        setUseSimulation(true);
      }
    };

    void initCamera();

    return () => {
      active = false;
      stopCameraStream(streamRef.current);
      streamRef.current = null;
      realtimeClient.attachLocalStream(null);
    };
  }, [useSimulation, selectedDeviceId, isDuo, cameraRestartNonce]);

  // Ensure local <video> never loses srcObject across layout/slot transitions or rejoins
  useEffect(() => {
    const el = videoRef.current;
    const stream = streamRef.current;
    if (el && stream && !useSimulation) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});
    }
  }, [roomCapacity, activeRole, useSimulation]);

  // Lightweight WebSocket JPEG preview fallback (240x180 @ ~1.7 FPS) ONLY while
  // at least one connected peer doesn't yet have unmuted WebRTC P2P video (e.g. during handshake or strict CGNAT).
  useEffect(() => {
    if (!isDuo || !roomCode || connectedCount < 2 || useSimulation) return;
    const scratch = document.createElement('canvas');
    scratch.width = 240;
    scratch.height = 180;
    const sCtx = scratch.getContext('2d');
    if (!sCtx) return;

    const sendTick = () => {
      if (!realtimeClient.needsPreviewFallback()) return;
      const vid = videoRef.current;
      if (!hasCameraFrame(vid)) return;
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const scale = Math.max(240 / vw, 180 / vh);
      const sw = 240 / scale;
      const sh = 180 / scale;
      const sx = (vw - sw) / 2;
      const sy = (vh - sh) / 2;

      sCtx.save();
      if (mirror) {
        sCtx.translate(240, 0);
        sCtx.scale(-1, 1);
      }
      sCtx.drawImage(vid, sx, sy, sw, sh, 0, 0, 240, 180);
      sCtx.restore();

      const jpegUrl = scratch.toDataURL('image/jpeg', 0.44);
      realtimeClient.sendPreviewFrame(jpegUrl);
    };

    const initialTimer = window.setTimeout(sendTick, 220);
    const interval = window.setInterval(sendTick, 620);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [isDuo, roomCode, connectedCount, useSimulation, mirror]);

  // Self-healing watchdog for Squad/Duo: if a connected peer stays without live decoded video
  // for > 4s (e.g. one-way SSRC or muted track after late camera start), request a clean renegotiation.
  const liveWebRtcByRoleRef = useRef(liveWebRtcByRole);
  liveWebRtcByRoleRef.current = liveWebRtcByRole;
  const connectedOtherRolesKey = useMemo(
    () =>
      (liveSnapshot?.participants ?? [])
        .filter((p) => p.connected && p.role !== activeRole)
        .map((p) => p.role)
        .sort()
        .join(','),
    [liveSnapshot?.participants, activeRole]
  );

  useEffect(() => {
    if (!isDuo || !roomCode || !connectedOtherRolesKey) return;
    const roles = connectedOtherRolesKey.split(',') as ParticipantRole[];
    const checkStalled = () => {
      for (const role of roles) {
        if (!liveWebRtcByRoleRef.current[role]) {
          realtimeClient.requestPeerVideoRefresh(role);
        }
      }
    };
    const firstCheck = window.setTimeout(checkStalled, 4000);
    const repeatCheck = window.setInterval(checkStalled, 6000);
    return () => {
      window.clearTimeout(firstCheck);
      window.clearInterval(repeatCheck);
    };
  }, [isDuo, roomCode, connectedOtherRolesKey]);

  useEffect(() => {
    if (!showCameraEffects) return;
    const ctx = effectsCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const reduced = prefersReducedMotion();
    let rafId = 0;

    const draw = (timeMs: number) => {
      ctx.clearRect(0, 0, frameSize.width, frameSize.height);
      const mySlotIdx = Math.max(0, visibleSlots.indexOf(activeRole));
      const localBox = classicSlotCameraBox(
        frameSize.width,
        frameSize.height,
        mode,
        roomCapacity,
        mySlotIdx
      );
      const localEl = videoRef.current;
      if (localAccessory !== 'none') {
        drawClassicPhotoEffects(
          ctx,
          localBox,
          {
            accessory: {
              id: localAccessory,
              face: localTracking.getFaces(timeMs),
              timeMs,
              reducedMotion: reduced,
            },
          },
          hasCameraFrame(localEl) ? localEl : undefined,
          mirror
        );
      }

      const remoteEntries = [
        { role: remoteRoleA, stream: remoteStreamA, acc: remoteAccA, ref: remoteVideoRefA, track: remoteTrackA },
        { role: remoteRoleB, stream: remoteStreamB, acc: remoteAccB, ref: remoteVideoRefB, track: remoteTrackB },
        { role: remoteRoleC, stream: remoteStreamC, acc: remoteAccC, ref: remoteVideoRefC, track: remoteTrackC },
      ];

      for (const entry of remoteEntries) {
        if (!entry.role || !entry.stream || entry.acc === 'none') continue;
        const slotIdx = visibleSlots.indexOf(entry.role);
        if (slotIdx < 0) continue;
        const box = classicSlotCameraBox(
          frameSize.width,
          frameSize.height,
          mode,
          roomCapacity,
          slotIdx
        );
        const remoteEl = entry.ref.current;
        drawClassicPhotoEffects(
          ctx,
          box,
          {
            accessory: {
              id: entry.acc,
              face: entry.track.getFaces(timeMs),
              timeMs,
              reducedMotion: reduced,
            },
          },
          hasCameraFrame(remoteEl) ? remoteEl : undefined
        );
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    showCameraEffects,
    mode,
    roomCapacity,
    frameSize.width,
    frameSize.height,
    visibleSlots,
    activeRole,
    localAccessory,
    remoteRoleA,
    remoteRoleB,
    remoteRoleC,
    remoteStreamA,
    remoteStreamB,
    remoteStreamC,
    remoteAccA,
    remoteAccB,
    remoteAccC,
    localTracking.getFaces,
    remoteTrackA.getFaces,
    remoteTrackB.getFaces,
    remoteTrackC.getFaces,
    mirror,
  ]);

  const [captureError, setCaptureError] = useState<string | null>(null);

  const performSnapAtIndex = (slotIdx: number) => {
    const targetFrame = frames[slotIdx];
    const width = isDuo ? frameSize.width / 2 : frameSize.width;
    const height = isSquad ? frameSize.height / 2 : frameSize.height;
    let dataUrl = '';

    if (!useSimulation && hasCameraFrame(videoRef.current)) {
      const snapNow = performance.now();
      dataUrl = captureVideoFrameToDataUrl(videoRef.current, {
        mirror,
        width,
        height,
        effects: {
          accessory: {
            id: localAccessory,
            face: localTracking.getFaces(snapNow),
            timeMs: snapNow,
            reducedMotion: prefersReducedMotion(),
          },
        },
      });
    } else if (useSimulation && targetFrame) {
      dataUrl = createSimulatedPoseDataUrl(
        activeRole === 'host'
          ? targetFrame.hostPose
          : SLOT_PLACEHOLDER_EMOJI[activeRole] ?? targetFrame.guestPose,
        `${targetFrame.label} (${getParticipantRoleLabel(activeRole, roomCapacity).toUpperCase()})`,
        SLOT_PLACEHOLDER_BG[activeRole] ?? targetFrame.accentBg,
        'none',
        width,
        height
      );
    }

    if (!dataUrl) {
      setCaptureError('Pose belum berhasil diambil. Cek kamera lalu coba lagi.');
      return false;
    }
    setCaptureError(null);
    setFlashActive(true);
    onCaptureFrame(slotIdx, dataUrl, activeRole);
    window.setTimeout(() => setFlashActive(false), 240);
    return true;
  };

  const performSnapRef = useRef(performSnapAtIndex);
  performSnapRef.current = performSnapAtIndex;
  const pendingHostRetakePoseRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      isDuo &&
      activeRole === 'host' &&
      approved &&
      prompt?.requestedBy === 'host' &&
      pendingHostRetakePoseRef.current === currentShot + 1 &&
      !liveSnapshot?.countdown &&
      !busy
    ) {
      pendingHostRetakePoseRef.current = null;
      realtimeClient.requestCountdown(currentShot + 1);
    }
  }, [isDuo, activeRole, approved, prompt?.requestedBy, prompt?.requestId, currentShot, liveSnapshot?.countdown, busy]);

  useEffect(() => {
    const sched = realtimeState?.lastScheduledCountdown;
    if (
      !isDuo ||
      !sched ||
      (realtimeState?.transport === 'websocket' &&
        liveSnapshot?.countdown?.attemptId !== sched.attemptId) ||
      (sched.retakeRole && sched.retakeRole !== activeRole) ||
      sched.attemptId === lastHandledAttemptRef.current
    ) {
      return;
    }
    lastHandledAttemptRef.current = sched.attemptId;

    const targetIdx = Math.max(0, Math.min(takeCount - 1, sched.takeNumber - 1));
    setCurrentShot(targetIdx);

    const estimatedNowServer = Date.now() + (realtimeState?.clockOffsetMs ?? 0);
    const totalWaitMs = Math.max(
      900,
      Math.min(4000, sched.targetCaptureAtServer - estimatedNowServer)
    );
    const stepMs = Math.round(totalWaitMs / 3);

    setCountdown(3);
    const t2 = window.setTimeout(() => setCountdown(2), stepMs);
    const t1 = window.setTimeout(() => setCountdown(1), stepMs * 2);
    const t0 = window.setTimeout(() => {
      setCountdown(null);
      performSnapRef.current(targetIdx);
    }, totalWaitMs);

    return () => {
      window.clearTimeout(t2);
      window.clearTimeout(t1);
      window.clearTimeout(t0);
      setCountdown(null);
    };
  }, [realtimeState?.lastScheduledCountdown, liveSnapshot?.countdown?.attemptId]);

  const localTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(localTimer.current), []);
  const triggerSingleShot = (slotOverride?: number) => {
    if (busy || (!isDuo && waitingForAccessory)) return;
    const targetIndex = slotOverride ?? currentShot;

    if (mode === 'duo' && liveSnapshot) {
      realtimeClient.requestCountdown(targetIndex + 1);
      return;
    }

    const totalMs = countdownSec * 1000;
    const stepMs = Math.round(totalMs / countdownSec);
    let remaining: number = countdownSec;
    setCountdown(remaining);

    const tick = (localTimer.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setCountdown(remaining);
      } else {
        window.clearInterval(tick);
        setCountdown(null);
        performSnapAtIndex(targetIndex);
      }
    }, stepMs));
  };

  const burstTimers = useRef<number[]>([]);
  useEffect(() => () => burstTimers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const after = (callback: () => void, delay: number) => {
    burstTimers.current.push(window.setTimeout(callback, delay));
  };
  const triggerAutoCaptureSequence = () => {
    if (busy || waitingForAccessory) return;
    setIsAutoBursting(true);
    let idx = 0;

    const runStep = () => {
      setCurrentShot(idx);
      const stepWaitMs = countdownSec === 5 ? 850 : 520;
      setCountdown(3);
      after(() => setCountdown(2), stepWaitMs);
      after(() => setCountdown(1), stepWaitMs * 2);
      after(() => {
        setCountdown(null);
        if (!performSnapAtIndex(idx)) {
          setIsAutoBursting(false);
          return;
        }
        idx += 1;
        if (idx < takeCount) {
          after(runStep, 520);
        } else {
          setIsAutoBursting(false);
          setCurrentShot(0);
          after(() => {
            onNavigate('editor');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }, 550);
        }
      }, stepWaitMs * 3);
    };

    runStep();
  };

  const handleCopy = (type: 'code' | 'link') => {
    const value = type === 'code' ? roomCode : shareInviteUrl;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedType(type);
    window.setTimeout(() => setCopiedType('none'), 2000);
  };

  const capturedCount = frames
    .slice(0, takeCount)
    .filter((f) => Boolean(f.imageDataUrl)).length;

  const getRemoteVideoRefForRole = (role: ParticipantRole): React.MutableRefObject<HTMLVideoElement | null> => {
    if (role === remoteRoleA) return remoteVideoRefA;
    if (role === remoteRoleB) return remoteVideoRefB;
    return remoteVideoRefC;
  };

  const renderSlotTile = (slotRole: ParticipantRole, slotIdx: number) => {
    const isLocal = slotRole === activeRole;
    const roleLabel = getParticipantRoleLabel(slotRole, roomCapacity);
    const isRoleConnected = isLocal || connectedRoleSet.has(slotRole);
    const remoteStreamForSlot = isLocal ? null : getRemoteStreamForRole(slotRole);
    const syncedSlotPhoto = isLocal ? undefined : getFramePhotoForRole(frames[currentShot], slotRole);

    if (isLocal) {
      return (
        <div
          key={slotRole}
          className={`classic-camera-cell ${useSimulation ? 'surface-light' : ''}`}
          style={{
            background: useSimulation ? SLOT_PLACEHOLDER_BG[slotRole] : '#09090B',
          }}
        >
          {isDuo && (
            <span
              style={{
                position: 'absolute',
                top: 10,
                left: 10,
                zIndex: 8,
                background: 'rgba(24,24,27,0.78)',
                color: '#FFFFFF',
                fontSize: '0.68rem',
                fontWeight: 800,
                padding: '3px 9px',
                borderRadius: 999,
              }}
            >
              {roleLabel.toUpperCase()} (KAMU)
            </span>
          )}

          {!useSimulation ? (
            <video
              ref={videoRef}
              aria-label={isDuo ? `Kamera ${roleLabel}` : 'Kamera kamu'}
              autoPlay
              playsInline
              muted
              style={{
                transform: mirror ? 'scaleX(-1)' : 'none',
                filter: activeFilterCss,
                transition: 'filter 0.2s ease',
              }}
            />
          ) : (
            <div
              style={{
                textAlign: 'center',
                filter: activeFilterCss,
                padding: 16,
              }}
            >
              <div style={{ fontSize: isSquad ? '3rem' : '4.4rem', marginBottom: 6 }}>
                {(slotRole === 'host'
                  ? frames[currentShot]?.hostPose
                  : SLOT_PLACEHOLDER_EMOJI[slotRole]) ?? '😊✌️'}
              </div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#18181B' }}>
                {isDuo ? `Kamera ${roleLabel} (Simulasi)` : 'Kamera Simulasi'}
              </div>
            </div>
          )}

          {roomCode && <DuoVoiceControls key={roomCode} />}
        </div>
      );
    }

    const badgePositionStyle: React.CSSProperties =
      slotIdx % 2 === 1 ? { top: 10, right: 10 } : { top: 10, left: 10 };
    const hasLiveWebRtc = Boolean(remoteStreamForSlot && liveWebRtcByRole[slotRole] && isRoleConnected);
    const relayPreviewUrl = isRoleConnected ? realtimeState?.remotePreviews?.[slotRole] : undefined;
    const showingLiveVisual = hasLiveWebRtc || Boolean(relayPreviewUrl);

    return (
      <div
        key={slotRole}
        className={`classic-camera-cell ${!showingLiveVisual ? 'surface-light' : ''}`}
        style={{
          background: showingLiveVisual ? '#09090B' : SLOT_PLACEHOLDER_BG[slotRole],
        }}
      >
        <span
          style={{
            position: 'absolute',
            ...badgePositionStyle,
            zIndex: 8,
            background: hasLiveWebRtc
              ? 'rgba(21, 128, 61, 0.88)'
              : relayPreviewUrl
              ? 'rgba(13, 148, 136, 0.88)'
              : isRoleConnected
              ? 'rgba(37, 99, 235, 0.85)'
              : 'rgba(24, 24, 27, 0.72)',
            color: '#FFFFFF',
            fontSize: '0.66rem',
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
          }}
        >
          {roleLabel.toUpperCase()}
          {hasLiveWebRtc
            ? ' • LIVE'
            : relayPreviewUrl
            ? ' • LIVE'
            : isRoleConnected
            ? ' • MENGHUBUNGKAN…'
            : syncedSlotPhoto
            ? ' • FOTO TERSIMPAN'
            : ''}
        </span>

        {remoteStreamForSlot && (
          <RemoteSlotVideo
            videoRef={getRemoteVideoRefForRole(slotRole)}
            stream={remoteStreamForSlot}
            label={roleLabel}
            filterCss={activeFilterCss}
            visible={hasLiveWebRtc}
            onActiveChange={(active) => {
              setLiveWebRtcByRole((prev) =>
                Boolean(prev[slotRole]) === active ? prev : { ...prev, [slotRole]: active }
              );
            }}
          />
        )}

        {!hasLiveWebRtc && relayPreviewUrl ? (
          <img
            src={relayPreviewUrl}
            alt={`Preview live ${roleLabel}`}
            style={{ filter: activeFilterCss }}
          />
        ) : !hasLiveWebRtc && syncedSlotPhoto && isRoleConnected ? (
          <img
            src={syncedSlotPhoto}
            alt={`Foto ${roleLabel}`}
            style={{ filter: activeFilterCss }}
          />
        ) : !hasLiveWebRtc ? (
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              textAlign: 'center',
              padding: isSquad ? 12 : 20,
              filter: activeFilterCss,
            }}
          >
            <div style={{ fontSize: isSquad ? '2.6rem' : '4.1rem', marginBottom: 6 }}>
              {SLOT_PLACEHOLDER_EMOJI[slotRole]}
            </div>
            <div style={{ fontSize: isSquad ? '0.76rem' : '0.82rem', fontWeight: 700, color: '#18181B' }}>
              {isRoleConnected
                ? `Menghubungkan video ${roleLabel}…`
                : `Menunggu ${roleLabel} masuk…`}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const accessoryRolesToRender: readonly ParticipantRole[] = useMemo(() => {
    if (!isDuo) return ['host'] as const;
    if (activeRole !== 'host') return [activeRole] as const;
    return visibleSlots;
  }, [isDuo, activeRole, visibleSlots]);

  return (
    <div className="page-stack" style={{ maxWidth: 1080, margin: '0 auto' }}>
      <section>
        <ClassicProgress
          current="camera"
          onSelect={onNavigate}
          disabled={busy}
          canOpenResults={canOpenResults}
        />

        {/* Clean Header Bar above Viewfinder + Live 2/4 Orang Switcher + Explicit Leave Room */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-lift"
              style={{
                minHeight: 36,
                padding: '6px 14px',
                fontSize: '0.8rem',
                ...(isDuo && liveSnapshot
                  ? { borderColor: '#B91C1C', color: '#B91C1C', background: '#FFF5F5' }
                  : {}),
              }}
              disabled={busy}
              onClick={handleLeaveOrSwitchMode}
            >
              {isDuo && liveSnapshot ? '🚪 Keluar Room' : 'Ganti Mode'}
            </button>

            {isDuo && liveSnapshot && activeRole === 'host' && (
              <div
                className="room-capacity-switcher"
                role="group"
                aria-label="Ubah mode jumlah orang di dalam room"
              >
                <button
                  type="button"
                  aria-pressed={roomCapacity === 2}
                  disabled={busy || connectedCount > 2}
                  title={
                    connectedCount > 2
                      ? `Tidak bisa ubah ke 2 orang saat ada ${connectedCount} peserta aktif di room`
                      : 'Switch ke Mode Duo (2 Orang)'
                  }
                  onClick={() => handleSwitchCapacity(2)}
                >
                  👥 2 Orang (Duo)
                </button>
                <button
                  type="button"
                  aria-pressed={roomCapacity === 4}
                  disabled={busy}
                  title="Switch ke Mode Squad (4 Orang)"
                  onClick={() => handleSwitchCapacity(4)}
                >
                  👨‍👩‍👧‍👦 4 Orang (Squad)
                </button>
              </div>
            )}
          </div>

          <div
            className="pill-tag"
            style={{ fontSize: '0.78rem', fontWeight: 800 }}
          >
            {isDuo
              ? isSquad
                ? `👨‍👩‍👧‍👦 Mode Squad (${connectedCount}/4 Online)`
                : `👥 Mode Duo (${connectedCount}/2 Online)`
              : '👤 Mode Solo'}{' '}
            · Pose {currentShot + 1}/{takeCount} ({capturedCount} tersimpan)
          </div>

          {devices.length > 1 && !useSimulation && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              style={{
                height: 34,
                borderRadius: 999,
                border: '1.5px solid #18181B',
                padding: '0 10px',
                fontSize: '0.75rem',
                fontWeight: 600,
                background: '#FFFFFF',
                color: '#18181B',
              }}
              aria-label="Pilih Kamera"
            >
              {devices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Kamera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
        </div>

        {cameraError && (
          <div
            className="clean-card surface-light"
            style={{
              background: '#FEF3C7',
              borderColor: '#D97706',
              padding: '10px 16px',
              marginBottom: 14,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: '0.82rem',
            }}
          >
            <span>
              <strong>Info Kamera:</strong> {cameraError}
            </span>
            <button
              type="button"
              className="btn btn-secondary-pop"
              style={{ minHeight: 30, padding: '4px 12px', fontSize: '0.74rem' }}
              onClick={() => {
                setCameraError(null);
                setUseSimulation(false);
              }}
            >
              Coba Aktifkan Webcam
            </button>
          </div>
        )}

        {/* Main Focused Studio Stage */}
        <div className="flipbook-camera-layout classic-camera-layout">
            <div className="flipbook-camera-stage">
              {/* Centered Rounded Viewfinder (Smoothly switches Solo 1x1, Duo 1x2, Squad 2x2) */}
              <div
                className="classic-camera-viewfinder"
                data-duo={isDuo && !isSquad}
                data-squad={isSquad}
                style={{ aspectRatio: `${frameSize.width} / ${frameSize.height}` }}
              >
                {flashActive && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      zIndex: 30,
                      background: '#FFFFFF',
                      pointerEvents: 'none',
                    }}
                  />
                )}

                {countdown !== null && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      zIndex: 25,
                      background: 'rgba(24, 24, 27, 0.42)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#FFFFFF',
                    }}
                  >
                    <div
                      style={{
                        fontFamily: 'var(--primitive-font-heading)',
                        fontSize: '5rem',
                        fontWeight: 800,
                        lineHeight: 1,
                      }}
                    >
                      {countdown}
                    </div>
                    <div style={{ fontWeight: 700, marginTop: 8, fontSize: '0.95rem' }}>
                      Pose #{currentShot + 1} — Senyum!
                    </div>
                  </div>
                )}

                {visibleSlots.map((slotRole, idx) => renderSlotTile(slotRole, idx))}

                {isDuo && <span className="camera-duo-divider" aria-hidden="true" />}
                {isSquad && <span className="camera-squad-row-divider" aria-hidden="true" />}
                {showCameraEffects && (
                  <canvas
                    ref={effectsCanvasRef}
                    className="flipbook-preview-effects"
                    width={frameSize.width}
                    height={frameSize.height}
                    aria-hidden="true"
                  />
                )}
              </div>

              <fieldset
                className="classic-camera-take-options"
                aria-label="Timer dan jumlah pose"
                disabled={busy || (isDuo && activeRole !== 'host')}
              >
                {([3, 5] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setCountdownSec(sec)}
                    style={{
                      background: countdownSec === sec ? '#FFFFFF' : 'transparent',
                      color: countdownSec === sec ? '#18181B' : '#FFFFFF',
                      border: 'none',
                      borderRadius: 999,
                      padding: '3px 9px',
                      fontSize: '0.73rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {sec}s
                  </button>
                ))}
                <span style={{ opacity: 0.35 }}>|</span>
                {([2, 3, 4] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      setIsCustomPoseActive(false);
                      onChangeTakeCount(cnt);
                    }}
                    style={{
                      background:
                        !isCustomPoseActive && takeCount === cnt
                          ? '#BC4374'
                          : 'transparent',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: 999,
                      padding: '3px 9px',
                      fontSize: '0.73rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {cnt} Pose
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setIsCustomPoseActive(true);
                    const parsed = Number.parseInt(customPoseInput, 10);
                    const clamped = Number.isFinite(parsed)
                      ? Math.max(1, Math.min(8, parsed))
                      : 6;
                    setCustomPoseInput(String(clamped));
                    onChangeTakeCount(clamped);
                  }}
                  style={{
                    background:
                      isCustomPoseActive || takeCount > 4 || takeCount === 1
                        ? '#BC4374'
                        : 'transparent',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: 999,
                    padding: '3px 9px',
                    fontSize: '0.73rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                  title="Atur jumlah pose kustom manual (maksimal 8)"
                >
                  Kustom
                </button>
                {(isCustomPoseActive || takeCount > 4 || takeCount === 1) && (
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      marginLeft: 2,
                    }}
                  >
                    <input
                      type="number"
                      min={1}
                      max={8}
                      aria-label="Input manual jumlah pose (maks 8)"
                      value={customPoseInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCustomPoseInput(raw);
                        const num = Number.parseInt(raw, 10);
                        if (Number.isFinite(num)) {
                          onChangeTakeCount(Math.max(1, Math.min(8, num)));
                        }
                      }}
                      onBlur={() => {
                        const num = Number.parseInt(customPoseInput, 10);
                        const clamped = Number.isFinite(num)
                          ? Math.max(1, Math.min(8, num))
                          : takeCount;
                        setCustomPoseInput(String(clamped));
                        onChangeTakeCount(clamped);
                      }}
                      style={{
                        width: 42,
                        height: 24,
                        borderRadius: 999,
                        border: '1.5px solid #FFFFFF',
                        background: '#FFFFFF',
                        color: '#18181B',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: '0.76rem',
                        padding: '0 2px',
                      }}
                    />
                    <span style={{ opacity: 0.85 }}>/8</span>
                  </label>
                )}
              </fieldset>

              {localAccessory !== 'none' && (
                <p className="text-muted classic-camera-status" role="status">
                  {!canTrack
                    ? 'Aksesori wajah tersedia saat kamera aktif.'
                    : waitingForAccessory
                    ? isDuo
                      ? 'Pelacakan wajah masih dimuat. Foto memakai efek yang sudah terlihat.'
                      : 'Menyiapkan pelacakan wajah.'
                    : localTracking.status === 'unavailable'
                    ? 'Pelacakan wajah belum tersedia.'
                    : localTracking.status === 'searching'
                    ? 'Arahkan wajah ke kamera untuk melihat aksesori.'
                    : 'Aksesori wajah aktif.'}
                </p>
              )}

              <fieldset
                className="flipbook-camera-accessories"
                aria-label="Aksesori Kamera"
                disabled={busy}
              >
                <h2>Aksesori</h2>
                {isDuo ? (
                  accessoryRolesToRender.length === 1 ? (
                    <CameraAccessoryRail
                      label={`Aksesori ${getParticipantRoleLabel(accessoryRolesToRender[0], roomCapacity)}`}
                      selected={activeDuoEffects.accessories[accessoryRolesToRender[0]] ?? 'none'}
                      onSelect={(id) =>
                        applyDuoEffect({ accessory: { role: accessoryRolesToRender[0], id } })
                      }
                    />
                  ) : (
                    <div className="flipbook-duo-accessories">
                      {accessoryRolesToRender.map((role) => {
                        const label = getParticipantRoleLabel(role, roomCapacity);
                        return (
                          <div key={role}>
                            <h3>{label}</h3>
                            <CameraAccessoryRail
                              label={'Aksesori ' + label}
                              selected={activeDuoEffects.accessories[role] ?? 'none'}
                              disabled={!canSetDuoEffects && role !== activeRole}
                              onSelect={(id) => applyDuoEffect({ accessory: { role, id } })}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <CameraAccessoryRail
                    label="Aksesori kamu"
                    selected={soloAccessory}
                    onSelect={setSoloAccessory}
                  />
                )}
              </fieldset>

              <div className="classic-pose-thumbs" role="group" aria-label="Slot pose">
                {frames.slice(0, takeCount).map((fr, idx) => {
                  const slotPhotos = visibleSlots
                    .map((r) => getFramePhotoForRole(fr, r))
                    .filter((u): u is string => Boolean(u));
                  return (
                    <button
                      key={fr.id}
                      type="button"
                      onClick={() => setCurrentShot(idx)}
                      aria-label={`Pose ${idx + 1}, ${slotPhotos.length > 0 ? 'sudah difoto' : 'kosong'}`}
                      aria-pressed={currentShot === idx}
                      disabled={busy}
                      className="surface-light"
                      style={{
                        width: takeCount > 4 ? 54 : 66,
                        height: takeCount > 4 ? 38 : 46,
                        padding: 0,
                        borderRadius: 12,
                        overflow: 'hidden',
                        border:
                          currentShot === idx
                            ? '3px solid #BC4374'
                            : '1.5px solid #18181B',
                        background: fr.accentBg,
                        cursor: 'pointer',
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      title={`Pilih slot Pose #${idx + 1}`}
                    >
                      {isSquad && slotPhotos.length >= 2 ? (
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gridTemplateRows: slotPhotos.length > 2 ? '1fr 1fr' : '1fr',
                            width: '100%',
                            height: '100%',
                            filter: activeFilterCss,
                          }}
                        >
                          {slotPhotos.slice(0, 4).map((url, pIdx) => (
                            <img
                              key={pIdx}
                              src={url}
                              alt={`${fr.label} #${pIdx + 1}`}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                gridColumn:
                                  slotPhotos.length === 3 && pIdx === 2 ? '1 / -1' : undefined,
                              }}
                            />
                          ))}
                        </div>
                      ) : isDuo && slotPhotos.length >= 2 ? (
                        <div style={{ display: 'flex', width: '100%', height: '100%', filter: activeFilterCss }}>
                          <img
                            src={slotPhotos[0]}
                            alt={`${fr.label} 1`}
                            style={{ width: '50%', height: '100%', objectFit: 'cover' }}
                          />
                          <img
                            src={slotPhotos[1]}
                            alt={`${fr.label} 2`}
                            style={{ width: '50%', height: '100%', objectFit: 'cover' }}
                          />
                        </div>
                      ) : slotPhotos[0] ? (
                        <img
                          src={slotPhotos[0]}
                          alt={fr.label}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            filter: activeFilterCss,
                          }}
                        />
                      ) : (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            color: '#18181B',
                          }}
                        >
                          {idx + 1}/{takeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {myPhoto && !busy && (
                <figure className="pose-review">
                  <img
                    src={myPhoto}
                    alt={'Hasil pose ' + (currentShot + 1)}
                    style={{ filter: activeFilterCss }}
                  />
                  <figcaption>Hasil pose {currentShot + 1}</figcaption>
                </figure>
              )}
              {captureError && (
                <p role="alert" style={{ color: isNight ? '#F87171' : '#DC2626', fontWeight: 700 }}>
                  {captureError}
                </p>
              )}

              <div className="classic-camera-actions">
                <button
                  type="button"
                  className="btn btn-lift"
                  style={{ minHeight: 46, padding: '8px 16px', fontSize: '0.84rem' }}
                  disabled={busy}
                  onClick={() => setMirror((m) => !m)}
                  title="Balik cermin kamera"
                >
                  🪞 {mirror ? 'Mirror ON' : 'Mirror OFF'}
                </button>

                {!myPhoto && !isDuo && (
                  <button
                    type="button"
                    className="btn btn-lift"
                    disabled={busy || waitingForAccessory || capturedCount > 0}
                    onClick={triggerAutoCaptureSequence}
                  >
                    Ambil semua otomatis
                  </button>
                )}

                {(!myPhoto || approved || !isDuo) && (!isDuo || activeRole === 'host') && (
                  <button
                    type="button"
                    className="btn btn-primary-pop"
                    disabled={
                      busy ||
                      (isDuo
                        ? !readyToSnapRoom || Boolean(liveSnapshot?.countdown)
                        : waitingForAccessory || (Boolean(myPhoto) && retakesLeft === 0))
                    }
                    onClick={() => triggerSingleShot()}
                  >
                    {approved || myPhoto ? 'Ulang Foto' : 'Jepret Pose ' + (currentShot + 1)}
                  </button>
                )}

                {isDuo && myPhoto && !approved && (
                  <button
                    type="button"
                    className="btn btn-lift"
                    disabled={busy || retakesLeft === 0 || prompt?.status === 'pending'}
                    onClick={() => {
                      if (activeRole === 'host') pendingHostRetakePoseRef.current = currentShot + 1;
                      realtimeClient.requestRetake(currentShot + 1);
                    }}
                  >
                    {activeRole !== 'host' ? 'Minta ulang ke Host' : 'Ulang Foto'}
                  </button>
                )}

                {myPhoto && (
                  <button
                    type="button"
                    className="btn btn-secondary-pop"
                    disabled={busy || (isDuo && !isCurrentPoseComplete)}
                    onClick={() => {
                      const next = frames.slice(0, takeCount).findIndex((f) => {
                        if (!f.imageDataUrl) return true;
                        if (!isDuo) return false;
                        const activeGuestRoles = connectedParticipants
                          .map((p) => p.role)
                          .filter((r) => r !== 'host');
                        if (activeGuestRoles.length === 0) {
                          return !(f.guestImageDataUrl || f.guest2ImageDataUrl || f.guest3ImageDataUrl);
                        }
                        return activeGuestRoles.some((r) => !getFramePhotoForRole(f, r));
                      });
                      if (next < 0) onNavigate('editor');
                      else setCurrentShot(next);
                    }}
                  >
                    Pakai Foto Ini
                  </button>
                )}

                {myPhoto && (
                  <small role="status">
                    Pose {currentShot + 1} · {retakesLeft} dari 3 pengulangan tersisa
                  </small>
                )}

                {isDuo &&
                  prompt?.status === 'pending' &&
                  (activeRole !== 'host' ? (
                    <p role="status">Menunggu persetujuan Host untuk pose {prompt.frameId}.</p>
                  ) : (
                    <>
                      <button
                        className="btn btn-primary-pop"
                        onClick={() => realtimeClient.decideRetake(prompt.requestId, true)}
                      >
                        Setujui ulang {getParticipantRoleLabel(prompt.requestedBy, roomCapacity)}
                      </button>
                      <button
                        className="btn btn-lift"
                        onClick={() => realtimeClient.decideRetake(prompt.requestId, false)}
                      >
                        Pakai foto sebelumnya
                      </button>
                    </>
                  ))}

                {isDuo && (
                  <p role="status">
                    {busy
                      ? 'Foto sedang diambil.'
                      : !readyToSnapRoom
                      ? isSquad
                        ? 'Menunggu minimal 1 teman bergabung ke room Squad (bisa untuk 2–4 orang).'
                        : 'Menunggu Host dan Guest tersambung.'
                      : (approved ? 'Foto ulang disetujui. ' : '') +
                        (activeRole === 'host'
                          ? `Tekan Jepret untuk mulai (${connectedCount}/${roomCapacity} peserta siap).`
                          : 'Tunggu Host memulai hitung mundur.')}
                  </p>
                )}

                {isDuo && realtimeState?.lastError && (
                  <p role="alert" style={{ color: isNight ? '#F87171' : '#DC2626', fontWeight: 700 }}>
                    {realtimeState.lastError}
                  </p>
                )}
              </div>
            </div>

            <fieldset
              className="flipbook-choice-panel flipbook-filter-panel"
              aria-label="Filter warna kamera"
              disabled={busy || (isDuo && !canSetDuoEffects)}
            >
              <h2>Filter</h2>
              <div className="flipbook-side-choices">
                {PHOTO_FILTER_PRESETS.map((filter) => (
                  <CameraChoice
                    key={filter.id}
                    label={filter.name}
                    cssFilter={filter.cssFilter}
                    selected={selectedFilter === filter.id}
                    onSelect={() => onChangeFilter(filter.id)}
                  />
                ))}
              </div>
            </fieldset>
          </div>
        {/* Inline Duo & Squad Invite Bar (Share Code + Share Link + Live Switch right under camera!) */}
        {mode === 'duo' && (
          <div
            className="clean-card card-tone-neutral"
            style={{
              marginTop: 14,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span
                className="pill-tag"
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  background: '#FFFFFF',
                  color: '#18181B',
                }}
              >
                🔒 Kode: {roomCode || 'Menunggu room'} ·{' '}
                {getParticipantRoleLabel(activeRole, roomCapacity)}
              </span>
              <span className="text-muted" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                {realtimeState?.webrtcState === 'connected'
                  ? `🟢 WebRTC Video Aktif (${connectedCount}/${roomCapacity} peserta)`
                  : realtimeState?.webrtcState === 'relay'
                  ? `🟣 WebRTC TURN Relay Aktif (${connectedCount}/${roomCapacity} peserta)`
                  : readyToSnapRoom
                  ? `Room terhubung (${connectedCount}/${roomCapacity}) · Menyiapkan video…`
                  : isSquad
                  ? '⏳ Bagikan kode atau link ke hingga 3 teman untuk masuk ke Squad'
                  : '⏳ Bagikan kode atau link ke 1 teman untuk masuk ke Duo'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-lift"
                style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                disabled={!roomCode}
                onClick={() => handleCopy('code')}
              >
                {copiedType === 'code' ? '✓ Kode Disalin' : '📋 Salin Kode'}
              </button>
              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                disabled={!roomCode}
                onClick={() => handleCopy('link')}
              >
                {copiedType === 'link' ? '✓ Link Disalin!' : '🔗 Salin Link Undangan'}
              </button>
              <button
                type="button"
                className="btn btn-lift"
                style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                disabled={!readyToSnapRoom}
                onClick={() => void realtimeClient.startWebRtcNegotiation()}
              >
                🔄 Sambungkan ulang video
              </button>
              {activeRole === 'host' && realtimeState?.turnAvailable && (
                <button
                  type="button"
                  className={`btn btn-lift ${
                    realtimeState?.forceTurnRelay ? 'active-pill' : ''
                  }`}
                  style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                  onClick={() =>
                    realtimeClient.setForceTurnRelay(!realtimeState?.forceTurnRelay)
                  }
                >
                  🛡️ TURN: {realtimeState?.forceTurnRelay ? 'ON' : 'OFF'}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
