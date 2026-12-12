import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomStore } from '../src/roomStore.ts';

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
