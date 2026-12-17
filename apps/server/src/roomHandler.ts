import { createHmac } from 'node:crypto';
import {
  PARTICIPANT_ROLES,
  getParticipantRoleLabel,
  type ClientToServerMessage,
  type ParticipantRole,
  type ServerToClientMessage,
} from '../../../packages/shared/src/index.ts';
import type { RoomStore } from './roomStore.ts';

export interface RoomConn {
  roomCode: string | null;
  participantId: string | null;
  role: ParticipantRole | null;
  unjoinedSince?: number;
}

export interface RoomHubContext<T extends RoomConn> {
  store: RoomStore;
  clients: Iterable<T>;
  sendJson: (conn: T, msg: ServerToClientMessage) => void;
  broadcastRoom: (code: string, msg: ServerToClientMessage, exclude?: T) => void;
  closeDuplicate: (conn: T) => void;
  turnUrl?: string;
  turnSecret?: string;
}

function sendTurn<T extends RoomConn>(hub: RoomHubContext<T>, conn: T): void {
  if (!hub.turnSecret || !hub.turnUrl || !conn.participantId) return;
  const username = `${Math.ceil(Date.now() / 1000 + 3600)}:${conn.participantId}`;
  const credential = createHmac('sha1', hub.turnSecret).update(username).digest('base64');
  hub.sendJson(conn, { type: 'room:turn', urls: hub.turnUrl, username, credential });
}

function attachAndRestoreParticipant<T extends RoomConn>(
  hub: RoomHubContext<T>,
  conn: T,
  joined: {
    code: string;
    role: ParticipantRole;
    participantId: string;
    rejoinToken: string;
    snapshot: Extract<ServerToClientMessage, { type: 'room:joined' }>['snapshot'];
  },
  restoreFrames: boolean
): void {
  for (const other of hub.clients) {
    if (other !== conn && other.participantId === joined.participantId) {
      other.roomCode = null;
      other.participantId = null;
      other.role = null;
      hub.closeDuplicate(other);
    }
  }
  conn.roomCode = joined.code;
  conn.participantId = joined.participantId;
  conn.role = joined.role;
  sendTurn(hub, conn);
  hub.sendJson(conn, {
    type: 'room:joined',
    code: joined.code,
    role: joined.role,
    participantId: joined.participantId,
    rejoinToken: joined.rejoinToken,
    snapshot: joined.snapshot,
  });
  if (restoreFrames) {
    for (const frame of hub.store.getStoredFrames(joined.code)) {
      for (const role of PARTICIPANT_ROLES) {
        const dataUrl =
          role === 'host'
            ? frame.hostDataUrl
            : role === 'guest'
            ? frame.guestDataUrl
            : role === 'guest2'
            ? frame.guest2DataUrl
            : frame.guest3DataUrl;
        if (dataUrl) {
          hub.sendJson(conn, { type: 'frame:media', role, frameIndex: frame.frameIndex, dataUrl });
        }
      }
    }
  }
  hub.broadcastRoom(joined.code, { type: 'room:snapshot', snapshot: joined.snapshot }, conn);
  if (joined.role !== 'host') {
    const label = getParticipantRoleLabel(joined.role, joined.snapshot.maxParticipants);
    hub.broadcastRoom(
      joined.code,
      {
        type: 'room:notice',
        kind: 'join',
        role: joined.role,
        displayName: label,
        message: `${label} bergabung ke room.`,
      },
      conn
    );
  }
}

export function handleRoomMessage<T extends RoomConn>(
  hub: RoomHubContext<T>,
  conn: T,
  msg: ClientToServerMessage
): void {
  if (msg.type === 'room:create' || msg.type === 'room:join') {
    if (conn.roomCode) handleRoomMessage(hub, conn, { type: 'room:leave' });
  }

  switch (msg.type) {
    case 'room:create': {
      const created = hub.store.createRoom({
        displayName: msg.displayName,
        mode: msg.mode,
        maxParticipants: msg.maxParticipants,
        takeCount: msg.takeCount,
        selectedFilter: msg.selectedFilter,
      });
      conn.roomCode = created.code;
      conn.participantId = created.participantId;
      conn.role = created.role;
      sendTurn(hub, conn);
      hub.sendJson(conn, {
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
      const joined = hub.store.joinRoom(msg.code, msg.displayName);
      if (!joined.ok) {
        hub.sendJson(conn, {
          type: 'room:error',
          errorCode: joined.errorCode,
          message: joined.message,
        });
        return;
      }
      attachAndRestoreParticipant(hub, conn, joined, true);
      return;
    }

    case 'room:rejoin': {
      const res = hub.store.rejoinRoom(msg.code, msg.rejoinToken);
      if (!res.ok) {
        hub.sendJson(conn, {
          type: 'room:error',
          errorCode: res.errorCode,
          message: res.message,
        });
        return;
      }
      attachAndRestoreParticipant(hub, conn, { ...res, rejoinToken: msg.rejoinToken }, true);
      return;
    }

    case 'room:leave': {
      if (conn.roomCode && conn.participantId) {
        const leavingCode = conn.roomCode;
        const prior = hub.store.getParticipant(leavingCode, conn.participantId);
        const snap = hub.store.markDisconnected(leavingCode, conn.participantId);
        if (snap) {
          hub.broadcastRoom(leavingCode, { type: 'room:snapshot', snapshot: snap }, conn);
          if (prior?.connected && prior.role !== 'host') {
            const label = getParticipantRoleLabel(prior.role, snap.maxParticipants);
            hub.broadcastRoom(
              leavingCode,
              {
                type: 'room:notice',
                kind: 'leave',
                role: prior.role,
                displayName: label,
                message: `${label} keluar dari room.`,
              },
              conn
            );
          }
        }
      }
      conn.roomCode = null;
      conn.participantId = null;
      conn.role = null;
      conn.unjoinedSince = Date.now();
      return;
    }

    case 'clock:ping': {
      const serverReceivedAt = Date.now();
      hub.sendJson(conn, {
        type: 'clock:pong',
        clientSentAt: msg.clientSentAt,
        serverReceivedAt,
        serverSentAt: Date.now(),
      });
      return;
    }

    case 'participant:ready': {
      if (!conn.roomCode || !conn.participantId) return;
      const snap = hub.store.setReady(conn.roomCode, conn.participantId, msg.ready);
      if (snap) {
        hub.broadcastRoom(conn.roomCode, {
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
      const res = hub.store.updateConfig(conn.roomCode, conn.role, {
        maxParticipants: msg.maxParticipants,
        takeCount: msg.takeCount,
        selectedFilter: msg.selectedFilter,
        layout: msg.layout,
        phase: msg.phase,
        classicCameraEffect: msg.classicCameraEffect,
        flipbookAccessory: msg.flipbookAccessory,
      });
      if (!res.ok) {
        hub.sendJson(conn, { type: 'room:error', errorCode: res.errorCode, message: res.message });
        return;
      }
      if (res.snapshot) {
        hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: res.snapshot });
        if (msg.maxParticipants !== undefined) {
          const modeLabel =
            res.snapshot.maxParticipants === 4 ? 'Squad (4 Orang)' : 'Duo (2 Orang)';
          hub.broadcastRoom(conn.roomCode, {
            type: 'room:notice',
            kind: 'capacity',
            role: conn.role,
            displayName: 'Host',
            message: `Mode room diubah ke ${modeLabel}.`,
          });
        }
      }
      return;
    }

    case 'capture:request': {
      if (!conn.roomCode || !conn.role) return;
      const res = hub.store.scheduleCountdown(conn.roomCode, conn.role, msg.takeNumber);
      if (!res.ok) {
        hub.sendJson(conn, { type: 'room:error', errorCode: res.errorCode, message: res.message });
        return;
      }
      hub.broadcastRoom(conn.roomCode, {
        type: 'capture:scheduled',
        countdown: res.countdown,
        snapshot: res.snapshot,
      });
      return;
    }

    case 'retake:request': {
      if (!conn.roomCode || !conn.role) return;
      const snap = hub.store.requestRetake(conn.roomCode, conn.role, msg.frameId);
      if (snap) hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
      return;
    }

    case 'retake:decision': {
      if (!conn.roomCode || !conn.role) return;
      const snap = hub.store.decideRetake(conn.roomCode, conn.role, msg.requestId, msg.approved);
      if (snap) hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
      return;
    }

    case 'capture:frame-sync': {
      if (!conn.roomCode || !conn.role) return;
      const snap = hub.store.syncCapturedFrame(
        conn.roomCode,
        conn.role,
        msg.frameIndex,
        msg.attemptId,
        msg.dataUrl
      );
      if (snap) {
        if (msg.dataUrl) {
          hub.broadcastRoom(conn.roomCode, {
            type: 'frame:media',
            frameIndex: msg.frameIndex,
            role: conn.role,
            dataUrl: msg.dataUrl,
          });
        }
        hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
      }
      return;
    }

    case 'editor:operation': {
      if (!conn.roomCode || !conn.role) return;
      const snap = hub.store.applyEditorOperation(conn.roomCode, conn.role, {
        opId: msg.opId,
        kind: msg.kind,
        stickerId: msg.stickerId,
        value: msg.value,
        placedSticker: msg.placedSticker,
        instanceId: msg.instanceId,
        patch: msg.patch,
      });
      if (snap) hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
      return;
    }

    case 'editor:personal-undo': {
      if (!conn.roomCode || !conn.role) return;
      const snap = hub.store.applyPersonalUndo(conn.roomCode, conn.role);
      if (snap) hub.broadcastRoom(conn.roomCode, { type: 'room:snapshot', snapshot: snap });
      return;
    }

    case 'webrtc:signal': {
      if (!conn.roomCode || !conn.role) return;
      if (msg.toRole) {
        for (const client of hub.clients) {
          if (client.roomCode === conn.roomCode && client !== conn && client.role === msg.toRole) {
            hub.sendJson(client, {
              type: 'webrtc:signal',
              fromRole: conn.role,
              toRole: msg.toRole,
              signal: msg.signal,
            });
          }
        }
        return;
      }
      hub.broadcastRoom(
        conn.roomCode,
        { type: 'webrtc:signal', fromRole: conn.role, signal: msg.signal },
        conn
      );
      return;
    }

    case 'peer:preview': {
      if (!conn.roomCode || !conn.role) return;
      hub.broadcastRoom(
        conn.roomCode,
        { type: 'peer:preview', fromRole: conn.role, dataUrl: msg.dataUrl },
        conn
      );
      return;
    }
  }
}
