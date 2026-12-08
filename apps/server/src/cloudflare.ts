import { createHmac } from 'node:crypto';
import type {
  ClientToServerMessage,
  ParticipantRole,
  ServerToClientMessage,
} from '../../../packages/shared/src/index.ts';
import { RoomStore } from './roomStore.ts';
import { parseMessage } from './validation.ts';

interface CfWebSocket extends WebSocket {
  accept(): void;
}

interface CfDurableObjectState {
  waitUntil(promise: Promise<unknown>): void;
}

interface CfEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  ROOM_HUB: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(request: Request): Promise<Response> };
  };
  TURN_URL?: string;
  TURN_SHARED_SECRET?: string;
}

interface ClientConn {
  socket: CfWebSocket;
  roomCode: string | null;
  participantId: string | null;
  role: ParticipantRole | null;
}

export class MomentosRoomHub {
  private readonly store = new RoomStore();
  private readonly clients = new Set<ClientConn>();
  private readonly startedAt = Date.now();
  private readonly env: CfEnv;

  constructor(_state: CfDurableObjectState, env: CfEnv) {
    this.env = env;
  }

  private sendJson(conn: ClientConn, msg: ServerToClientMessage): void {
    try {
      conn.socket.send(JSON.stringify(msg));
    } catch {
      // Ignore closed socket
    }
  }

  private sendTurn(conn: ClientConn): void {
    const secret = this.env.TURN_SHARED_SECRET;
    const urls = this.env.TURN_URL;
    if (!secret || !urls || !conn.participantId) return;
    const username = `${Math.ceil(Date.now() / 1000 + 3600)}:${conn.participantId}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    this.sendJson(conn, { type: 'room:turn', urls, username, credential });
  }

  private broadcastRoom(
    code: string,
    msg: ServerToClientMessage,
    exclude?: ClientConn
  ): void {
    for (const conn of this.clients) {
      if (conn.roomCode === code && conn !== exclude) {
        this.sendJson(conn, msg);
      }
    }
  }

  private handleMessage(conn: ClientConn, msg: ClientToServerMessage): void {
    this.store.sweepExpired();

    switch (msg.type) {
      case 'room:create': {
        if (conn.roomCode) this.handleMessage(conn, { type: 'room:leave' });
        const created = this.store.createRoom({
          displayName: msg.displayName,
          mode: msg.mode,
          takeCount: msg.takeCount,
          selectedFilter: msg.selectedFilter,
        });
        conn.roomCode = created.code;
        conn.participantId = created.participantId;
        conn.role = created.role;
        this.sendTurn(conn);
        this.sendJson(conn, {
          type: 'room:joined',
          code: created.code,
          role: created.role,
          participantId: created.participantId,
          rejoinToken: created.rejoinToken,
          snapshot: created.snapshot,
        });
        return;
      }

      case 'room:join': {
        if (conn.roomCode) this.handleMessage(conn, { type: 'room:leave' });
        const joined = this.store.joinRoom(msg.code, msg.displayName);
        if (!joined.ok) {
          this.sendJson(conn, {
            type: 'room:error',
            errorCode: joined.errorCode,
            message: joined.message,
          });
          return;
        }
        conn.roomCode = joined.code;
        conn.participantId = joined.participantId;
        conn.role = joined.role;
        this.sendTurn(conn);
        this.sendJson(conn, {
          type: 'room:joined',
          code: joined.code,
          role: joined.role,
          participantId: joined.participantId,
          rejoinToken: joined.rejoinToken,
          snapshot: joined.snapshot,
        });
        this.broadcastRoom(joined.code, { type: 'room:snapshot', snapshot: joined.snapshot }, conn);
        return;
      }

      case 'room:rejoin': {
        const res = this.store.rejoinRoom(msg.code, msg.rejoinToken);
        if (!res.ok) {
          this.sendJson(conn, {
            type: 'room:error',
            errorCode: res.errorCode,
            message: res.message,
          });
          return;
        }
        conn.roomCode = res.code;
        conn.participantId = res.participantId;
        conn.role = res.role;
        this.sendTurn(conn);
        this.sendJson(conn, {
          type: 'room:joined',
          code: res.code,
          role: res.role,
          participantId: res.participantId,
          rejoinToken: msg.rejoinToken,
          snapshot: res.snapshot,
        });
        this.broadcastRoom(res.code, { type: 'room:snapshot', snapshot: res.snapshot }, conn);
        return;
      }

      case 'room:leave': {
        if (conn.roomCode && conn.participantId) {
          const snap = this.store.markDisconnected(conn.roomCode, conn.participantId);
          if (snap) {
            this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap }, conn);
          }
        }
        conn.roomCode = null;
        conn.participantId = null;
        conn.role = null;
        return;
      }

      case 'clock:ping': {
        const serverReceivedAt = Date.now();
        this.sendJson(conn, {
          type: 'clock:pong',
          clientSentAt: msg.clientSentAt,
          serverReceivedAt,
          serverSentAt: Date.now(),
        });
        return;
      }

      case 'participant:ready': {
        if (!conn.roomCode || !conn.participantId) return;
        const snap = this.store.setReady(conn.roomCode, conn.participantId, msg.ready);
        if (snap) {
          this.broadcastRoom(conn.roomCode, {
            type: 'room:ready',
            code: snap.code,
            version: snap.version,
            phase: snap.phase,
            participants: snap.participants,
          });
        }
        return;
      }

      case 'session:config': {
        if (!conn.roomCode || !conn.role) return;
        const res = this.store.updateConfig(conn.roomCode, conn.role, {
          takeCount: msg.takeCount,
          selectedFilter: msg.selectedFilter,
          layout: msg.layout,
          phase: msg.phase,
          classicCameraEffect: msg.classicCameraEffect,
          flipbookAccessory: msg.flipbookAccessory,
        });
        if (!res.ok) {
          this.sendJson(conn, { type: 'room:error', errorCode: res.errorCode, message: res.message });
          return;
        }
        if (res.snapshot) {
          this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: res.snapshot });
        }
        return;
      }

      case 'capture:request': {
        if (!conn.roomCode || !conn.role) return;
        const res = this.store.scheduleCountdown(conn.roomCode, conn.role, msg.takeNumber);
        if (!res.ok) {
          this.sendJson(conn, { type: 'room:error', errorCode: res.errorCode, message: res.message });
          return;
        }
        this.broadcastRoom(conn.roomCode, {
          type: 'capture:scheduled',
          countdown: res.countdown,
          snapshot: res.snapshot,
        });
        return;
      }

      case 'retake:request': {
        if (!conn.roomCode || !conn.role) return;
        const snap = this.store.requestRetake(conn.roomCode, conn.role, msg.frameId);
        if (snap) this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        return;
      }

      case 'retake:decision': {
        if (!conn.roomCode || !conn.role) return;
        const snap = this.store.decideRetake(conn.roomCode, conn.role, msg.requestId, msg.approved);
        if (snap) this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        return;
      }

      case 'capture:frame-sync': {
        if (!conn.roomCode || !conn.role) return;
        const snap = this.store.syncCapturedFrame(
          conn.roomCode,
          conn.role,
          msg.frameIndex,
          msg.attemptId,
          msg.dataUrl
        );
        if (snap) this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        return;
      }

      case 'editor:operation': {
        if (!conn.roomCode || !conn.role) return;
        const snap = this.store.applyEditorOperation(conn.roomCode, conn.role, {
          opId: msg.opId,
          kind: msg.kind,
          stickerId: msg.stickerId,
          value: msg.value,
          placedSticker: msg.placedSticker,
          instanceId: msg.instanceId,
          patch: msg.patch,
        });
        if (snap) this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        return;
      }

      case 'editor:personal-undo': {
        if (!conn.roomCode || !conn.role) return;
        const snap = this.store.applyPersonalUndo(conn.roomCode, conn.role);
        if (snap) this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        return;
      }

      case 'webrtc:signal': {
        if (!conn.roomCode || !conn.role) return;
        this.broadcastRoom(
          conn.roomCode,
          { type: 'webrtc:signal', fromRole: conn.role, signal: msg.signal },
          conn
        );
        return;
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        service: '@momentos/cloudflare-hub',
        activeRooms: this.store.getActiveRoomCount(),
        connectedSockets: this.clients.size,
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        serverTime: Date.now(),
      });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const WebSocketPairCtor = (
      globalThis as unknown as {
        WebSocketPair: new () => { 0: CfWebSocket; 1: CfWebSocket };
      }
    ).WebSocketPair;
    const pair = new WebSocketPairCtor();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const conn: ClientConn = {
      socket: server,
      roomCode: null,
      participantId: null,
      role: null,
    };
    this.clients.add(conn);

    server.addEventListener('message', (event: MessageEvent) => {
      const parsed = parseMessage(String(event.data));
      if (!parsed) {
        this.sendJson(conn, {
          type: 'room:error',
          errorCode: 'BAD_REQUEST',
          message: 'Format payload JSON tidak valid.',
        });
        return;
      }
      this.handleMessage(conn, parsed);
    });

    const onClose = () => {
      this.clients.delete(conn);
      if (conn.roomCode && conn.participantId) {
        const snap = this.store.markDisconnected(conn.roomCode, conn.participantId);
        if (snap) {
          this.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
        }
      }
    };

    server.addEventListener('close', onClose);
    server.addEventListener('error', onClose);

    return new Response(null, { status: 101, webSocket: client } as ResponseInit & {
      webSocket: WebSocket;
    });
  }
}

export default {
  async fetch(request: Request, env: CfEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/ws' || url.pathname.startsWith('/api/')) {
      const id = env.ROOM_HUB.idFromName('global');
      return env.ROOM_HUB.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
