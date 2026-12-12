import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { cameraCoverCrop, flipbookCameraBoxes, hasCameraFrame, type Point } from '../../lib/cameraAccessories';
import { extractHeadPose, prefersReducedMotion } from '../../lib/trackingFilters';
import { DEMO_ANIMATION_MS, DEMO_HEIGHT, DEMO_WIDTH, type GestureVisual } from './drawEffectDemo';
import {
  gesturePlan,
  GestureDetector,
  needsHands,
  type FaceEvidence,
  type GestureEvidence,
} from './gestureRecognition';
import { type EffectDemo } from './effectDemos';
import { useFaceAccessoryTracking, useHandTracking } from './useFaceAccessoryTracking';

interface GestureTrackingOptions {
  videoRef: RefObject<HTMLVideoElement>;
  remoteVideoRef?: RefObject<HTMLVideoElement>;
  remoteStream?: MediaStream | null;
  enabled: boolean;
  effect: EffectDemo | null;
  prepareEffect?: EffectDemo | null;
  recording?: boolean;
  duo?: boolean;
  localIsGuest?: boolean;
  mirror?: boolean;
  localAccessory?: boolean;
  remoteAccessory?: boolean;
  retry?: number;
}

const PAIR_WINDOW_MS = 4000;

interface ActiveTrigger {
  startedAt: number;
  participant: 0 | 1;
  faceIndex: number;
  handIndex: number;
  manual?: boolean;
}

export function useLiveGestureEffect({
  videoRef, remoteVideoRef = videoRef, remoteStream = null, enabled, effect, prepareEffect, recording = false, duo = false,
  localIsGuest = false, mirror = true, localAccessory = false, remoteAccessory = false, retry = 0,
}: GestureTrackingOptions) {
  const plan = effect ? gesturePlan(effect.id, duo) : null;
  const firstKind = plan?.first;
  const secondKind = plan?.second ?? (plan?.combine === 'either' ? firstKind : undefined);
  const localKind = localIsGuest ? secondKind : firstKind;
  const remoteKind = localIsGuest ? firstKind : secondKind;
  const needsFace = (kind: typeof localKind) => !!kind && !needsHands(kind);
  const otherPlan = prepareEffect ? gesturePlan(prepareEffect.id, duo) : null;
  const otherSecond = otherPlan?.second ?? (otherPlan?.combine === 'either' ? otherPlan.first : undefined);
  const otherLocal = localIsGuest ? otherSecond : otherPlan?.first;
  const otherRemote = localIsGuest ? otherPlan?.first : otherSecond;

  // On-demand activation: only spin up face or hand models when currently needed
  const localFaceEnabled = enabled && (localAccessory || needsFace(localKind) || needsFace(otherLocal));
  const remoteFaceEnabled = enabled && duo && !!remoteStream && (remoteAccessory || needsFace(remoteKind) || needsFace(otherRemote));
  const localHandEnabled = enabled && (needsHands(localKind) || needsHands(otherLocal));
  const remoteHandEnabled = enabled && duo && !!remoteStream && (needsHands(remoteKind) || needsHands(otherRemote));

  const local = useFaceAccessoryTracking(videoRef, localFaceEnabled, null, retry);
  const remote = useFaceAccessoryTracking(remoteVideoRef, remoteFaceEnabled, remoteStream, retry);
  const localHand = useHandTracking(videoRef, localHandEnabled, null, retry);
  const remoteHand = useHandTracking(remoteVideoRef, remoteHandEnabled, remoteStream, retry);

  const active = useRef<ActiveTrigger | null>(null);
  const [phase, setPhase] = useState<'waiting' | 'partner' | 'playing'>('waiting');

  const triggerManual = useCallback(() => {
    if (!effect) return;
    active.current = {
      startedAt: performance.now(),
      participant: localIsGuest ? 1 : 0,
      faceIndex: 0,
      handIndex: 0,
      manual: true,
    };
    setPhase('playing');
  }, [effect, localIsGuest]);

  useEffect(() => {
    active.current = null;
    setPhase('waiting');
    if (!enabled || !effect) return;

    const currentPlan = gesturePlan(effect.id, duo);
    const kinds = [currentPlan.first, currentPlan.second ?? (currentPlan.combine === 'either' ? currentPlan.first : undefined)] as const;
    const detectors = [new GestureDetector(), new GestureDetector()];
    const sensors = localIsGuest
      ? [[remote, remoteHand], [local, localHand]] as const
      : [[local, localHand], [remote, remoteHand]] as const;
    const matchedAt = [-Infinity, -Infinity];
    const matchedFaceIdx = [0, 0];
    const matchedHandIdx = [0, 0];
    const latched = [false, false];
    let raf = 0;
    let previousPhase: typeof phase = 'waiting';

    const tick = (now: number) => {
      const inputs = sensors.map(([faceSensor, handSensor]): GestureEvidence => {
        const faceSample = faceSensor.sample.current;
        const handSample = handSensor.sample.current;
        let faces: FaceEvidence[] | undefined;
        if (faceSample && now - faceSample.time < 420 && faceSample.result.faceLandmarks.length > 0) {
          faces = faceSample.result.faceLandmarks.map((pts, idx) => ({
            points: pts,
            scores: faceSample.result.faceBlendshapes?.[idx]?.categories,
            yaw: extractHeadPose(faceSample.result.facialTransformationMatrixes?.[idx]?.data)?.yaw,
            aspect: faceSample.aspect,
          }));
        }
        return {
          faces,
          face: faces?.[0],
          hands: handSample && now - handSample.time < 420 ? {
            points: handSample.result.landmarks,
            aspect: handSample.aspect,
          } : undefined,
        };
      });

      const results = kinds.map((kind, index) =>
        kind ? detectors[index].detect(kind, inputs[index], now) : { matched: false }
      );
      results.forEach((res, index) => {
        if (res.matched && !latched[index]) {
          if (currentPlan.combine !== 'sequence' || index === 0 || now - matchedAt[0] < PAIR_WINDOW_MS) {
            matchedAt[index] = now;
            if (res.faceIndex !== undefined) matchedFaceIdx[index] = res.faceIndex;
            if (res.handIndex !== undefined) matchedHandIdx[index] = res.handIndex;
          }
        }
        latched[index] = res.matched;
      });

      const playing = active.current && now - active.current.startedAt < DEMO_ANIMATION_MS;
      if (!playing) {
        active.current = null;
        const recent = matchedAt.map(time => now - time < PAIR_WINDOW_MS);
        const completed = currentPlan.combine === 'single' ? recent[0] :
          currentPlan.combine === 'either' ? recent.some(Boolean) : recent.every(Boolean);
        if (completed) {
          const participant: 0 | 1 = currentPlan.combine === 'either' && matchedAt[1] > matchedAt[0] ? 1 : 0;
          active.current = {
            startedAt: now,
            participant,
            faceIndex: matchedFaceIdx[participant],
            handIndex: matchedHandIdx[participant],
          };
          matchedAt.fill(-Infinity);
        }
      }
      const next = active.current ? 'playing' :
        matchedAt.some(time => now - time < PAIR_WINDOW_MS) ? 'partner' : 'waiting';
      if (next !== previousPhase) {
        previousPhase = next;
        setPhase(next);
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      active.current = null;
    };
  }, [enabled, effect, recording, duo, localIsGuest, local.sample, remote.sample, localHand.sample, remoteHand.sample, retry]);

  const getVisual = (now: number): GestureVisual | null => {
    if (!effect || !active.current) return null;
    const elapsed = now - active.current.startedAt;
    if (elapsed < 0 || elapsed > DEMO_ANIMATION_MS) return null;
    const participantIsLocal = active.current.participant === (localIsGuest ? 1 : 0);
    const video = participantIsLocal ? videoRef.current : remoteVideoRef.current;
    const smoothedFaces = (participantIsLocal ? local : remote).getFaces(now);
    const face = smoothedFaces[active.current.faceIndex] ?? smoothedFaces[0] ?? null;
    const boxes = flipbookCameraBoxes(DEMO_WIDTH, DEMO_HEIGHT, duo ? 'duo' : 'solo', localIsGuest);
    const box = participantIsLocal ? boxes.local : boxes.remote;
    let anchor: GestureVisual['anchor'];

    const mapPoint = (pt: Point): Point | null => {
      if (!box || !hasCameraFrame(video)) return null;
      const crop = cameraCoverCrop(video.videoWidth, video.videoHeight, box);
      const rx = (pt.x * video.videoWidth - crop.x) / crop.width;
      const ry = (pt.y * video.videoHeight - crop.y) / crop.height;
      return {
        x: Math.min(0.95, Math.max(0.05, (box.x + (participantIsLocal && mirror ? 1 - rx : rx) * box.width) / DEMO_WIDTH)),
        y: Math.min(0.92, Math.max(0.08, (box.y + ry * box.height) / DEMO_HEIGHT)),
      };
    };

    if (box && effect.mode === 'solo') {
      anchor = { x: (box.x + box.width / 2) / DEMO_WIDTH, y: 0.57, scale: duo ? 0.75 : 1 };
      if (face && hasCameraFrame(video)) {
        const crop = cameraCoverCrop(video.videoWidth, video.videoHeight, box);
        const mapped = mapPoint(face.nose);
        const width = Math.hypot(
          (face.temples[1].x - face.temples[0].x) * video.videoWidth / crop.width * box.width,
          (face.temples[1].y - face.temples[0].y) * video.videoHeight / crop.height * box.height,
        );
        if (mapped) {
          anchor = {
            x: Math.min(0.9, Math.max(0.1, mapped.x)),
            y: Math.min(0.87, Math.max(0.38, mapped.y)),
            scale: Math.min(1.3, Math.max(0.65, width / 106)),
          };
        }
      }
    }

    const trackedHands = (participantIsLocal ? localHand : remoteHand).getHands(now);
    const matchedHand = trackedHands[active.current.handIndex] ?? trackedHands[0];

    if (effect.id === 'finger-heart' && matchedHand && box) {
      const mapped = mapPoint(matchedHand.indexTip);
      if (mapped) {
        anchor = { x: mapped.x, y: mapped.y, scale: duo ? 0.75 : 1 };
      }
    }

    // Collect smooth hand ribbon trail for motion trail effects
    let trail: Point[] | undefined;
    if ((effect.id === 'color-trail-wave' || effect.id === 'magic-wipe') && matchedHand && matchedHand.trail.length >= 2) {
      const pts: Point[] = [];
      for (const samplePt of matchedHand.trail) {
        const mapped = mapPoint(samplePt);
        if (mapped) pts.push(mapped);
      }
      if (pts.length >= 2) trail = pts;
    }

    const reducedMotion = prefersReducedMotion();
    return {
      effect,
      progress: reducedMotion ? 0.72 : elapsed / DEMO_ANIMATION_MS,
      anchor,
      trail,
      reducedMotion,
    };
  };

  const statuses = [];
  if (otherLocal) statuses.push(needsHands(otherLocal) ? localHand.status : local.status);
  if (duo && otherRemote) statuses.push(needsHands(otherRemote) ? remoteHand.status : remote.status);
  if (localKind) statuses.push(needsHands(localKind) ? localHand.status : local.status);
  if (duo && remoteKind) statuses.push(needsHands(remoteKind) ? remoteHand.status : remote.status);
  const loading = statuses.some(status => status === 'loading' || status === 'idle');
  const unavailable = statuses.includes('unavailable');
  const searching = statuses.includes('searching');
  const status = !enabled ? 'idle' : unavailable ? 'unavailable' : loading ? 'loading' : searching ? 'searching' : 'tracking';

  return { local, remote, localHand, remoteHand, phase, status, getVisual, triggerManual };
}

export function gestureInstructions(effect: EffectDemo, duo: boolean) {
  if (effect.mode === 'duo' && !duo && effect.id === 'magic-wipe') return 'Dekatkan telapak ke kamera, lalu sibakkan ke samping.';
  if (effect.mode === 'duo' && duo) return 'Host: ' + effect.gestures[0] + ' · Guest: ' + effect.gestures[1];
  return effect.gestures[0];
}

export function gestureStatusText(status: string, phase: string) {
  if (status === 'unavailable') return 'Pelacakan gestur gagal dimuat. Periksa internet, lalu coba lagi atau gunakan tombol picu manual.';
  if (status === 'loading') return 'Menyiapkan pelacakan gestur…';
  if (phase === 'playing') return 'Gestur terdeteksi. Efek aktif!';
  if (phase === 'partner') return 'Gestur pertama terdeteksi. Menunggu pasangan.';
  if (status === 'searching') return 'Arahkan wajah atau tangan sesuai petunjuk ke kamera.';
  return 'Siap mendeteksi gestur.';
}
