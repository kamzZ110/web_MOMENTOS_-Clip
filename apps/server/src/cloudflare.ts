import type { ParticipantRole, ServerToClientMessage } from '../../../packages/shared/src/index.ts';
import { handleRoomMessage, type RoomHubContext } from './roomHandler.ts';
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
  private readonly hubContext: RoomHubContext<ClientConn>;

  constructor(_state: CfDurableObjectState, env: CfEnv) {
    this.env = env;
    this.hubContext = {
      store: this.store,
      clients: this.clients,
      sendJson: (conn, msg) => this.sendJson(conn, msg),
      broadcastRoom: (code, msg, exclude) => this.broadcastRoom(code, msg, exclude),
      closeDuplicate: (conn) => {
        try {
          conn.socket.close(1000, 'Sesi tersambung kembali');
        } catch {
          // Ignore closed socket
        }
      },
      turnUrl: env.TURN_URL,
      turnSecret: env.TURN_SHARED_SECRET,
    };
  }

  private sendJson(conn: ClientConn, msg: ServerToClientMessage): void {
    try {
      conn.socket.send(JSON.stringify(msg));
    } catch {
      // Ignore closed socket
    }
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

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      this.store.sweepExpired();
      return Response.json({
        ok: true,
        service: '@momentos/cloudflare-hub',
        activeRooms: this.store.getActiveRoomCount(),
        connectedSockets: this.clients.size,
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        serverTime: Date.now(),
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const origin = request.headers.get('Origin');
    if (!origin || origin !== url.origin) {
      return new Response('Forbidden', { status: 403 });
    }
    if (this.clients.size >= 256) {
      return new Response('Server sibuk', { status: 503 });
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
      const raw = typeof event.data === 'string' ? event.data : '';
      if (!raw || raw.length > 4 * 1024 * 1024) {
        this.sendJson(conn, {
          type: 'room:error',
          errorCode: 'BAD_REQUEST',
          message: 'Payload WebSocket tidak valid atau terlalu besar.',
        });
        return;
      }
      const parsed = parseMessage(raw);
      if (!parsed) {
        this.sendJson(conn, {
          type: 'room:error',
          errorCode: 'BAD_REQUEST',
          message: 'Format payload JSON tidak valid.',
        });
        return;
      }
      this.store.sweepExpired();
      for (const snap of this.store.expireCountdowns(Date.now())) {
        this.broadcastRoom(snap.code, { type: 'room:snapshot', snapshot: snap });
      }
      if (parsed.type === 'room:create' && this.store.getActiveRoomCount() >= 128) {
        this.sendJson(conn, {
          type: 'room:error',
          errorCode: 'BAD_REQUEST',
          message: 'Server room penuh sementara. Coba lagi sebentar.',
        });
        return;
      }
      handleRoomMessage(this.hubContext, conn, parsed);
    });

    const onClose = () => {
      this.clients.delete(conn);
      handleRoomMessage(this.hubContext, conn, { type: 'room:leave' });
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
    const assetRes = await env.ASSETS.fetch(request);
    if (
      assetRes.status === 404 &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      url.pathname.startsWith('/event/') &&
      !/\.[a-z0-9]+$/i.test(url.pathname)
    ) {
      return env.ASSETS.fetch(new Request(new URL('/event/', url), request));
    }
    return assetRes;
  },
};
