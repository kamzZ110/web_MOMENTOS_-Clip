import assert from 'node:assert/strict';
import test from 'node:test';
import { IDLE_ROOM_TTL_MS, RoomStore } from '../src/roomStore.ts';
import { handleRoomMessage } from '../src/roomHandler.ts';
import { parseMessage } from '../src/validation.ts';

function duo() {
  const store = new RoomStore();
  const host = store.createRoom({ mode: 'duo', takeCount: 4 });
  const guest = store.joinRoom(host.code, 'Guest');
  assert.ok(guest.ok);
  return { store, host, guest, code: host.code };
}

test('Host can capture and start approved retakes without a manual Ready step', () => {
  const { store, code, host } = duo();
  assert.equal(store.scheduleCountdown(code, 'guest', 1).ok, false);
  const first = store.scheduleCountdown(code, 'host', 1);
  assert.ok(first.ok);
  assert.ok(first.snapshot.participants.every(p => !p.ready));
  assert.equal(store.setReady(code, host.participantId, true), null);
  const id = first.countdown.attemptId;
  const image = 'data:image/png;base64,QUJD';
  assert.ok(store.syncCapturedFrame(code, 'host', 0, id, image));
  assert.equal(store.syncCapturedFrame(code, 'host', 0, id, image), null);
  const review = store.syncCapturedFrame(code, 'guest', 0, id, image);
  assert.equal(review.phase, 'review');
  assert.equal(review.syncedFrames[0].guestDataUrl, undefined);
  assert.equal(store.getStoredFrames(code)[0].guestDataUrl, image);
  assert.equal(store.scheduleCountdown(code, 'host', 1).ok, false);

  const requested = store.requestRetake(code, 'guest', 1);
  assert.equal(store.scheduleCountdown(code, 'host', 1).ok, false);
  const approved = store.decideRetake(code, 'host', requested.retakePrompt.requestId, true);
  assert.ok(approved.participants.every(p => !p.ready));
  const retake = store.scheduleCountdown(code, 'host', 1);
  assert.ok(retake.ok);
  assert.equal(store.syncCapturedFrame(code, 'guest', 0, id, image), null);
  assert.equal(store.syncCapturedFrame(code, 'host', 0, retake.countdown.attemptId, image), null);
  assert.equal(store.syncCapturedFrame(code, 'guest', 0, retake.countdown.attemptId, image).syncedFrames[0].retakes.guest, 1);
});

test('an interrupted countdown can be retried after Guest reconnects', () => {
  const { store, code, guest } = duo();
  const first = store.scheduleCountdown(code, 'host', 1);
  assert.ok(first.ok);
  const [expired] = store.expireCountdowns(first.countdown.targetCaptureAtServer + 16_000);
  assert.equal(expired.countdown, null);
  store.markDisconnected(code, guest.participantId);
  assert.equal(store.scheduleCountdown(code, 'host', 1).ok, false);
  assert.ok(store.rejoinRoom(code, guest.rejoinToken).ok);
  assert.ok(store.scheduleCountdown(code, 'host', 1).ok);
});

test('Guest can change their own Classic and Flipbook accessories', () => {
  const { store, code } = duo();
  const guestAccessory = { role: 'guest', id: 'santa-hat' };
  const hostAccessory = { ...guestAccessory, role: 'host' };
  const classic = store.updateConfig(code, 'guest', { classicCameraEffect: { accessory: guestAccessory } });
  assert.equal(classic.snapshot?.classicCameraEffects.accessories.guest, guestAccessory.id);
  const flipbook = store.updateConfig(code, 'guest', { flipbookAccessory: guestAccessory });
  assert.equal(flipbook.snapshot?.flipbookAccessories.guest, guestAccessory.id);
  assert.equal(store.updateConfig(code, 'guest', { classicCameraEffect: { accessory: hostAccessory } }).ok, false);
  assert.equal(store.updateConfig(code, 'guest', { classicCameraEffect: { overlay: 'none', accessory: guestAccessory } }).ok, false);
  assert.equal(store.updateConfig(code, 'guest', { flipbookAccessory: hostAccessory }).ok, false);
  assert.ok(store.updateConfig(code, 'host', { flipbookAccessory: guestAccessory }).ok);
});

test('Solo admission and Duo session phases are enforced by the store', () => {
  const { store, code } = duo();
  assert.equal(store.joinRoom(store.createRoom({ mode: 'solo' }).code, 'Guest').ok, false);
  assert.equal(store.updateConfig(code, 'guest', { phase: 'ended' }).ok, false);
  assert.equal(store.updateConfig(code, 'host', { phase: 'countdown' }).ok, false);
});

test('Guest can rejoin via joinRoom after disconnecting, and Host disconnect ends Duo room', () => {
  const { store, code, host, guest } = duo();
  assert.equal(store.joinRoom(code, 'Other').ok, false);

  store.markDisconnected(code, guest.participantId);
  const rejoined = store.joinRoom(code, 'Guest');
  assert.ok(rejoined.ok);
  assert.notEqual(rejoined.rejoinToken, guest.rejoinToken);

  const ended = store.markDisconnected(code, host.participantId);
  assert.equal(ended?.phase, 'ended');
  assert.equal(store.joinRoom(code, 'Guest').ok, false);
});

test('Squad (4 participants) admission, leave & immediate re-join, and live Duo <-> Squad switching', () => {
  const store = new RoomStore();
  const host = store.createRoom({ mode: 'duo', maxParticipants: 4, takeCount: 4 });
  assert.equal(host.snapshot.maxParticipants, 4);

  const g1 = store.joinRoom(host.code, 'Guest 1');
  const g2 = store.joinRoom(host.code, 'Guest 2');
  const g3 = store.joinRoom(host.code, 'Guest 3');
  assert.ok(g1.ok && g1.role === 'guest');
  assert.ok(g2.ok && g2.role === 'guest2');
  assert.ok(g3.ok && g3.role === 'guest3');
  assert.equal(store.joinRoom(host.code, 'Guest 4').ok, false);

  // Cannot shrink 4 -> 2 while >2 participants are actively connected
  assert.equal(store.updateConfig(host.code, 'host', { maxParticipants: 2 }).ok, false);
  // Guest cannot change maxParticipants
  assert.equal(store.updateConfig(host.code, 'guest', { maxParticipants: 2 }).ok, false);

  // Guest 2 accidentally leaves -> can immediately re-join the exact room!
  store.markDisconnected(host.code, g2.participantId);
  const g2Rejoined = store.joinRoom(host.code, 'Guest 2 Back');
  assert.ok(g2Rejoined.ok && g2Rejoined.role === 'guest2');

  // Synchronized Squad capture across all 4 connected participants
  const scheduled = store.scheduleCountdown(host.code, 'host', 1);
  assert.ok(scheduled.ok);
  const attemptId = scheduled.countdown.attemptId;
  const img = 'data:image/png;base64,QUJD';
  assert.ok(store.syncCapturedFrame(host.code, 'host', 0, attemptId, img));
  assert.ok(store.syncCapturedFrame(host.code, 'guest', 0, attemptId, img));
  assert.ok(store.syncCapturedFrame(host.code, 'guest2', 0, attemptId, img));
  const finalSnap = store.syncCapturedFrame(host.code, 'guest3', 0, attemptId, img);
  assert.equal(finalSnap?.phase, 'review');
  assert.equal(store.getStoredFrames(host.code)[0].guest2DataUrl, img);
  assert.equal(store.getStoredFrames(host.code)[0].guest3DataUrl, img);

  // When Guest 2 and Guest 3 leave, Host can switch live to Duo (2 participants) and back to Squad (4 participants)
  store.markDisconnected(host.code, g2Rejoined.participantId);
  store.markDisconnected(host.code, g3.participantId);
  const switchedToDuo = store.updateConfig(host.code, 'host', { maxParticipants: 2 });
  assert.ok(switchedToDuo.ok);
  assert.equal(switchedToDuo.snapshot?.maxParticipants, 2);
  assert.equal(store.joinRoom(host.code, 'Extra').ok, false);

  const switchedToSquad = store.updateConfig(host.code, 'host', { maxParticipants: 4 });
  assert.ok(switchedToSquad.ok);
  assert.equal(switchedToSquad.snapshot?.maxParticipants, 4);
  assert.ok(store.joinRoom(host.code, 'New Squad Member').ok);
});

test('roomHandler emits floating notice events on join/leave/capacity and routes targeted WebRTC signals', () => {
  const store = new RoomStore();
  const clients = new Set();
  const inbox = new Map();
  const makeConn = (name) => {
    const conn = { name, roomCode: null, participantId: null, role: null };
    clients.add(conn);
    inbox.set(conn, []);
    return conn;
  };
  const hub = {
    store,
    clients,
    sendJson: (conn, msg) => inbox.get(conn).push(msg),
    broadcastRoom: (code, msg, exclude) => {
      for (const c of clients) {
        if (c.roomCode === code && c !== exclude) inbox.get(c).push(msg);
      }
    },
    closeDuplicate: () => {},
  };

  const hostConn = makeConn('host');
  const g1Conn = makeConn('g1');
  const g2Conn = makeConn('g2');

  handleRoomMessage(hub, hostConn, { type: 'room:create', mode: 'duo', maxParticipants: 2 });
  const roomCode = hostConn.roomCode;
  assert.ok(roomCode);

  handleRoomMessage(hub, g1Conn, { type: 'room:join', code: roomCode });
  assert.equal(g1Conn.role, 'guest');
  assert.ok(inbox.get(hostConn).some((m) => m.type === 'room:notice' && m.kind === 'join'));

  // Accidental leave by Guest -> Host receives leave notice, and Guest can immediately join again!
  inbox.get(hostConn).length = 0;
  handleRoomMessage(hub, g1Conn, { type: 'room:leave' });
  assert.equal(g1Conn.roomCode, null);
  assert.ok(inbox.get(hostConn).some((m) => m.type === 'room:notice' && m.kind === 'leave'));

  handleRoomMessage(hub, g1Conn, { type: 'room:join', code: roomCode });
  assert.equal(g1Conn.role, 'guest');
  assert.equal(g1Conn.roomCode, roomCode);

  // Live switch inside room from Duo (2) -> Squad (4)
  handleRoomMessage(hub, hostConn, { type: 'session:config', maxParticipants: 4 });
  assert.ok(inbox.get(g1Conn).some((m) => m.type === 'room:notice' && m.kind === 'capacity'));

  // 3rd person joins Squad room as guest2
  handleRoomMessage(hub, g2Conn, { type: 'room:join', code: roomCode });
  assert.equal(g2Conn.role, 'guest2');

  // Targeted WebRTC offer from host -> guest2 only reaches guest2 (not guest1!)
  inbox.get(g1Conn).length = 0;
  inbox.get(g2Conn).length = 0;
  handleRoomMessage(hub, hostConn, {
    type: 'webrtc:signal',
    toRole: 'guest2',
    signal: { kind: 'offer', sdp: 'v=0' },
  });
  assert.equal(inbox.get(g1Conn).filter((m) => m.type === 'webrtc:signal').length, 0);
  assert.equal(inbox.get(g2Conn).filter((m) => m.type === 'webrtc:signal').length, 1);

  // Verify Zod validation accepts Squad roles, maxParticipants, toRole, renegotiate, and peer:preview
  assert.ok(parseMessage(JSON.stringify({ type: 'room:create', mode: 'duo', maxParticipants: 4 })));
  assert.ok(parseMessage(JSON.stringify({ type: 'session:config', maxParticipants: 2 })));
  assert.ok(
    parseMessage(
      JSON.stringify({
        type: 'webrtc:signal',
        toRole: 'guest3',
        signal: { kind: 'offer', sdp: 'v=0' },
      })
    )
  );
  assert.ok(
    parseMessage(
      JSON.stringify({
        type: 'webrtc:signal',
        toRole: 'host',
        signal: { kind: 'renegotiate' },
      })
    )
  );
  const previewJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  assert.ok(parseMessage(JSON.stringify({ type: 'peer:preview', dataUrl: previewJpeg })));

  // Verify peer:preview broadcasts live fallback frame to other peers in the room
  inbox.get(hostConn).length = 0;
  inbox.get(g1Conn).length = 0;
  handleRoomMessage(hub, g2Conn, { type: 'peer:preview', dataUrl: previewJpeg });
  assert.equal(inbox.get(hostConn).filter((m) => m.type === 'peer:preview' && m.fromRole === 'guest2').length, 1);
  assert.equal(inbox.get(g1Conn).filter((m) => m.type === 'peer:preview' && m.fromRole === 'guest2').length, 1);
});

test('abandoned Host room sets idleDestroyAt and is swept after IDLE_ROOM_TTL_MS', () => {
  const store = new RoomStore();
  const host = store.createRoom({ mode: 'duo' });
  const ended = store.markDisconnected(host.code, host.participantId);
  assert.equal(ended?.phase, 'ended');
  assert.ok(ended?.idleDestroyAt && ended.idleDestroyAt <= Date.now() + IDLE_ROOM_TTL_MS + 100);
  const originalNow = Date.now;
  Date.now = () => ended.idleDestroyAt + 1;
  try {
    assert.deepEqual(store.sweepExpired(), [host.code]);
    assert.equal(store.getActiveRoomCount(), 0);
  } finally {
    Date.now = originalNow;
  }
});

test('collaborative editor enforces idempotency, pause guard, unique stickers, and personal undo', () => {
  const { store, code, guest } = duo();
  const sticker = {
    instanceId: 'ps-1',
    stickerId: 'stk-sparkle',
    emoji: '✨',
    label: 'Starburst Spark',
    owner: 'host',
    xPct: 50,
    yPct: 50,
    scale: 1,
    rotation: 0,
  };

  const s1 = store.applyEditorOperation(code, 'host', { opId: 'op-1', kind: 'add-sticker', placedSticker: sticker });
  assert.equal(s1?.editorState.placedStickers.length, 1);
  // Duplicate opId is idempotent; duplicate instanceId with new opId is rejected
  const dupOp = store.applyEditorOperation(code, 'host', { opId: 'op-1', kind: 'add-sticker', placedSticker: sticker });
  assert.equal(dupOp?.editorState.placedStickers.length, 1);
  assert.equal(store.applyEditorOperation(code, 'host', { opId: 'op-2', kind: 'add-sticker', placedSticker: sticker }), null);

  const s2 = store.applyEditorOperation(code, 'guest', { opId: 'op-3', kind: 'set-caption', value: 'Hello' });
  assert.equal(s2?.editorState.caption, 'Hello');

  // Personal undo by host removes host sticker without reverting guest caption
  const afterUndo = store.applyPersonalUndo(code, 'host');
  assert.equal(afterUndo?.editorState.placedStickers.length, 0);
  assert.equal(afterUndo?.editorState.caption, 'Hello');

  // Disconnecting guest pauses editor and rejects edits
  store.markDisconnected(code, guest.participantId);
  assert.equal(store.applyEditorOperation(code, 'host', { opId: 'op-4', kind: 'set-caption', value: 'Blocked' }), null);
});

test('retake limit caps retakes per role per pose at 3', () => {
  const { store, code } = duo();
  const img = 'data:image/png;base64,QUJD';
  const init = store.scheduleCountdown(code, 'host', 1);
  assert.ok(init.ok);
  assert.ok(store.syncCapturedFrame(code, 'host', 0, init.countdown.attemptId, img));
  assert.ok(store.syncCapturedFrame(code, 'guest', 0, init.countdown.attemptId, img));

  for (let i = 0; i < 3; i++) {
    const req = store.requestRetake(code, 'host', 1);
    assert.ok(req);
    const sched = store.scheduleCountdown(code, 'host', 1);
    assert.ok(sched.ok);
    assert.ok(store.syncCapturedFrame(code, 'host', 0, sched.countdown.attemptId, img));
  }
  assert.equal(store.requestRetake(code, 'host', 1), null);
});
