import type { Point } from '../../lib/cameraAccessories';
import type { EffectDemoId } from './effectDemos';

export type GestureKind = 'mouth-open' | 'shake' | 'kiss' |
  'palm' | 'cover' | 'wipe' | 'thumbs-up' | 'wave' | 'smile' | 'finger-heart';

export interface GesturePlan {
  first: GestureKind;
  second?: GestureKind;
  combine: 'single' | 'either' | 'both' | 'sequence';
}

export function gesturePlan(id: EffectDemoId, duo: boolean): GesturePlan {
  switch (id) {
    case 'smile-bloom': return { first: 'smile', combine: duo ? 'either' : 'single' };
    case 'finger-heart': return { first: 'finger-heart', combine: duo ? 'either' : 'single' };
    case 'high-five-link': return { first: 'palm', second: 'palm', combine: 'both' };
    case 'comic-boom': return { first: 'mouth-open', combine: duo ? 'either' : 'single' };
    case 'nope-shake': return { first: 'shake', combine: duo ? 'either' : 'single' };
    case 'kiss-relay': return duo ? { first: 'kiss', second: 'palm', combine: 'sequence' } : { first: 'kiss', combine: 'single' };
    case 'magic-wipe': return duo ? { first: 'cover', second: 'wave', combine: 'sequence' } : { first: 'wipe', combine: 'single' };
    case 'power-up-duo': return duo ? { first: 'thumbs-up', second: 'thumbs-up', combine: 'both' } : { first: 'thumbs-up', combine: 'single' };
    case 'color-trail-wave': return duo ? { first: 'wave', second: 'wave', combine: 'both' } : { first: 'wave', combine: 'single' };
  }
}

export function needsHands(kind: GestureKind | undefined) {
  return kind !== undefined && ['finger-heart', 'palm', 'cover', 'wipe', 'thumbs-up', 'wave'].includes(kind);
}

export interface FaceEvidence {
  points: readonly Point[];
  scores?: readonly { categoryName: string; score: number }[];
  yaw?: number;
  aspect: number;
}

export interface HandEvidence {
  points: readonly (readonly Point[])[];
  aspect: number;
}

export interface GestureEvidence {
  face?: FaceEvidence;
  faces?: readonly FaceEvidence[];
  hands?: HandEvidence;
}

export interface GestureMatch {
  matched: boolean;
  faceIndex?: number;
  handIndex?: number;
}

function distance(a: Point | undefined, b: Point | undefined, aspect: number) {
  return a && b ? Math.hypot((a.x - b.x) * aspect, a.y - b.y) : 0;
}

function extended(points: readonly Point[], finger: number, aspect: number) {
  const base = 5 + finger * 4;
  const segment = distance(points[base], points[base + 1], aspect);
  return segment > 0 && distance(points[base], points[base + 3], aspect) > segment * 1.52 &&
    distance(points[0], points[base + 3], aspect) > distance(points[0], points[base + 1], aspect) * 1.10;
}

function fingers(points: readonly Point[], aspect: number) {
  return [0, 1, 2, 3].map(finger => extended(points, finger, aspect));
}

function getScore(scores: FaceEvidence['scores'], name: string): number {
  if (!scores) return 0;
  for (let i = 0; i < scores.length; i++) {
    if (scores[i].categoryName === name) return scores[i].score;
  }
  return 0;
}

const GESTURE_COOLDOWN_MS = 550;

export class GestureDetector {
  private readonly shakeStates = new Map<number, { side: number; sideAt: number }>();
  private readonly waveStates = new Map<number, { x: number; at: number }>();
  private readonly engaged = new Map<GestureKind, boolean>();
  private readonly lastTriggerAt = new Map<GestureKind, number>();
  private coveredAt = -Infinity;
  private coveredHandIdx = 0;
  private motionUntil = -Infinity;
  private motionFaceIdx: number | undefined;
  private motionHandIdx: number | undefined;

  private applyHysteresis(
    kind: GestureKind,
    enterCondition: boolean,
    stayCondition: boolean,
    now: number,
  ): boolean {
    const wasEngaged = this.engaged.get(kind) ?? false;
    const lastFired = this.lastTriggerAt.get(kind) ?? -Infinity;
    if (!wasEngaged) {
      if (enterCondition && now - lastFired >= GESTURE_COOLDOWN_MS) {
        this.engaged.set(kind, true);
        this.lastTriggerAt.set(kind, now);
        return true;
      }
      return false;
    }
    if (!stayCondition) {
      this.engaged.set(kind, false);
      return false;
    }
    return true;
  }

  matches(kind: GestureKind, evidence: GestureEvidence, now: number): boolean {
    return this.detect(kind, evidence, now).matched;
  }

  detect(kind: GestureKind, evidence: GestureEvidence, now: number): GestureMatch {
    const faceList: readonly FaceEvidence[] =
      evidence.faces && evidence.faces.length > 0
        ? evidence.faces
        : evidence.face ? [evidence.face] : [];

    // Face-based gestures evaluated across ALL detected faces
    if (kind === 'smile' || kind === 'mouth-open' || kind === 'kiss' || kind === 'shake') {
      if (faceList.length === 0) {
        this.engaged.set(kind, false);
        return { matched: false };
      }

      if (kind === 'smile') {
        let bestScore = 0;
        let bestIdx = 0;
        for (let i = 0; i < faceList.length; i++) {
          const s = faceList[i].scores;
          const smile = (getScore(s, 'mouthSmileLeft') + getScore(s, 'mouthSmileRight')) / 2;
          const cheek = (getScore(s, 'cheekSquintLeft') + getScore(s, 'cheekSquintRight')) / 2;
          const combined = smile * 0.78 + cheek * 0.22;
          if (combined > bestScore) {
            bestScore = combined;
            bestIdx = i;
          }
        }
        const matched = this.applyHysteresis(kind, bestScore > 0.42, bestScore > 0.28, now);
        return matched ? { matched: true, faceIndex: bestIdx } : { matched: false };
      }

      if (kind === 'mouth-open') {
        let bestEnter = false;
        let bestStay = false;
        let bestStrength = 0;
        let bestIdx = 0;
        for (let i = 0; i < faceList.length; i++) {
          const f = faceList[i];
          const jaw = getScore(f.scores, 'jawOpen');
          const eyeWide = (getScore(f.scores, 'eyeWideLeft') + getScore(f.scores, 'eyeWideRight')) / 2;
          const mouthW = distance(f.points[61], f.points[291], f.aspect);
          const ratio = mouthW > 0 ? distance(f.points[13], f.points[14], f.aspect) / mouthW : 0;
          const strength = Math.max(jaw + eyeWide * 0.16, ratio * 1.3);
          const enter = jaw > 0.46 || (jaw > 0.34 && eyeWide > 0.34) || ratio > 0.34;
          const stay = jaw > 0.30 || ratio > 0.24;
          if (strength > bestStrength) {
            bestStrength = strength;
            bestIdx = i;
          }
          if (enter) bestEnter = true;
          if (stay) bestStay = true;
        }
        const matched = this.applyHysteresis(kind, bestEnter, bestStay, now);
        return matched ? { matched: true, faceIndex: bestIdx } : { matched: false };
      }

      if (kind === 'kiss') {
        let bestScore = 0;
        let bestIdx = 0;
        for (let i = 0; i < faceList.length; i++) {
          const s = faceList[i].scores;
          const score = Math.max(getScore(s, 'mouthPucker'), getScore(s, 'mouthFunnel') * 0.82);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        const matched = this.applyHysteresis(kind, bestScore > 0.46, bestScore > 0.30, now);
        return matched ? { matched: true, faceIndex: bestIdx } : { matched: false };
      }

      // Shake head (evaluated per face using 3D yaw when available, normalized otherwise)
      for (let i = 0; i < faceList.length; i++) {
        const f = faceList[i];
        let yawNorm = 0;
        if (typeof f.yaw === 'number' && Number.isFinite(f.yaw)) {
          yawNorm = f.yaw * 0.45;
        } else {
          const nose = f.points[1];
          const left = f.points[234];
          const right = f.points[454];
          if (!nose || !left || !right) continue;
          const width = Math.abs(right.x - left.x);
          yawNorm = width > 0 ? (nose.x - (right.x + left.x) / 2) / width : 0;
        }
        const side = yawNorm > 0.07 ? 1 : yawNorm < -0.07 ? -1 : 0;
        const prev = this.shakeStates.get(i) ?? { side: 0, sideAt: -Infinity };
        if (side && side !== prev.side) {
          if (prev.side && now - prev.sideAt < 1300) {
            this.motionUntil = now + 260;
            this.motionFaceIdx = i;
          }
          this.shakeStates.set(i, { side, sideAt: now });
        }
      }
      return now < this.motionUntil
        ? { matched: true, faceIndex: this.motionFaceIdx ?? 0 }
        : { matched: false };
    }

    // Hand-based gestures evaluated across ALL detected hands (scale-normalized)
    if (!evidence.hands || evidence.hands.points.length === 0) {
      if (kind === 'wipe' && now - this.coveredAt < 1500) {
        this.motionUntil = now + 260;
        this.motionHandIdx = this.coveredHandIdx;
        this.coveredAt = -Infinity;
        return { matched: true, handIndex: this.motionHandIdx };
      }
      this.engaged.set(kind, false);
      return { matched: false };
    }

    const hands = evidence.hands.points;
    const handAspect = evidence.hands.aspect;
    const scaleNorm = Math.min(1, Math.max(0.55, Math.min(handAspect, 1 / Math.max(0.4, handAspect))));

    switch (kind) {
      case 'finger-heart': {
        let hitIdx = -1;
        let stayIdx = -1;
        for (let i = 0; i < hands.length; i++) {
          const hand = hands[i];
          if (hand.length < 21) continue;
          const palmSize = distance(hand[0], hand[9], handAspect);
          if (palmSize < 0.03) continue;
          const pinch = distance(hand[4], hand[8], handAspect) / palmSize;
          const restClosed = !fingers(hand, handAspect).slice(1).some(Boolean);
          if (hand[8].y < hand[5].y && restClosed) {
            if (pinch < 0.34) hitIdx = i;
            if (pinch < 0.44) stayIdx = i;
          }
        }
        const matched = this.applyHysteresis(kind, hitIdx >= 0, stayIdx >= 0, now);
        return matched ? { matched: true, handIndex: hitIdx >= 0 ? hitIdx : stayIdx } : { matched: false };
      }

      case 'palm': {
        const idx = hands.findIndex(hand => fingers(hand, handAspect).every(Boolean));
        const matched = this.applyHysteresis(kind, idx >= 0, idx >= 0, now);
        return matched ? { matched: true, handIndex: idx } : { matched: false };
      }

      case 'thumbs-up': {
        let hitIdx = -1;
        for (let i = 0; i < hands.length; i++) {
          const hand = hands[i];
          if (!hand[4] || !hand[3] || !hand[2] || !hand[5]) continue;
          if (
            !fingers(hand, handAspect).some(Boolean) &&
            hand[4].y < hand[5].y &&
            distance(hand[4], hand[2], handAspect) > distance(hand[3], hand[2], handAspect) * 1.48
          ) {
            hitIdx = i;
            break;
          }
        }
        const matched = this.applyHysteresis(kind, hitIdx >= 0, hitIdx >= 0, now);
        return matched ? { matched: true, handIndex: hitIdx } : { matched: false };
      }

      case 'cover': {
        const threshold = 0.28 * scaleNorm;
        const idx = hands.findIndex(hand => distance(hand[0], hand[9], handAspect) > threshold);
        const matched = this.applyHysteresis(kind, idx >= 0, idx >= 0, now);
        return matched ? { matched: true, handIndex: idx } : { matched: false };
      }

      case 'wipe': {
        const threshold = 0.28 * scaleNorm;
        const nearIdx = hands.findIndex(hand => distance(hand[0], hand[9], handAspect) > threshold);
        if (nearIdx >= 0) {
          this.coveredAt = now;
          this.coveredHandIdx = nearIdx;
        } else if (now - this.coveredAt < 1500) {
          this.motionUntil = now + 260;
          this.motionHandIdx = this.coveredHandIdx;
          this.coveredAt = -Infinity;
        }
        return now < this.motionUntil
          ? { matched: true, handIndex: this.motionHandIdx ?? 0 }
          : { matched: false };
      }

      case 'wave': {
        for (let i = 0; i < hands.length; i++) {
          const hand = hands[i];
          if (!fingers(hand, handAspect).every(Boolean) || !hand[9]) continue;
          const palmSize = Math.max(0.08, distance(hand[0], hand[9], handAspect));
          const prev = this.waveStates.get(i);
          if (!prev || now - prev.at > 780) {
            this.waveStates.set(i, { x: hand[9].x, at: now });
          } else if (Math.abs(hand[9].x - prev.x) > Math.max(0.08, palmSize * 0.55)) {
            this.motionUntil = now + 280;
            this.motionHandIdx = i;
            this.waveStates.set(i, { x: hand[9].x, at: now });
          }
        }
        return now < this.motionUntil
          ? { matched: true, handIndex: this.motionHandIdx ?? 0 }
          : { matched: false };
      }
    }
  }
}
