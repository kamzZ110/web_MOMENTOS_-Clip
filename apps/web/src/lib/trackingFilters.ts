import type { FaceAnchors, Point, TrackedFace } from './cameraAccessories';

export interface TrackingProfile {
  tier: 'desktop' | 'mobile';
  numFaces: number;
  numHands: number;
  baseIntervalMs: number;
  maxIntervalMs: number;
  longEdge: number;
  particleScale: number;
}

export interface HeadPose3D {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface TrackedHand {
  id: number;
  wrist: Point;
  thumbTip: Point;
  indexTip: Point;
  palmCenter: Point;
  trail: readonly { x: number; y: number; time: number }[];
}

export const TRACKING_GRACE_MS = 250;
const HAND_TRAIL_MAX_POINTS = 14;
const HAND_TRAIL_WINDOW_MS = 450;

let cachedProfile: TrackingProfile | null = null;

export function getTrackingProfile(): TrackingProfile {
  if (cachedProfile) return cachedProfile;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      tier: 'desktop',
      numFaces: 4,
      numHands: 4,
      baseIntervalMs: 33,
      maxIntervalMs: 85,
      longEdge: 480,
      particleScale: 1,
    };
  }
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const lowCores = (navigator.hardwareConcurrency ?? 8) <= 6;
  const isMobile = coarsePointer || mobileUa || lowCores;

  cachedProfile = isMobile
    ? {
        tier: 'mobile',
        numFaces: 3,
        numHands: 2,
        baseIntervalMs: 60,
        maxIntervalMs: 100,
        longEdge: 360,
        particleScale: 0.5,
      }
    : {
        tier: 'desktop',
        numFaces: 4,
        numHands: 4,
        baseIntervalMs: 33,
        maxIntervalMs: 85,
        longEdge: 480,
        particleScale: 1,
      };
  return cachedProfile;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Lightweight 1D One-Euro Filter (Casiez et al.) for smooth 60fps landmark interpolation
 * without lag during fast head or hand movement.
 */
export class OneEuroFilter1D {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  constructor(minCutoff = 1.6, beta = 0.035, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(dtSec: number, cutoff: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dtSec);
  }

  filter(value: number, timestampMs: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = value;
      this.tPrev = timestampMs;
      return value;
    }
    const dtSec = Math.max(0.004, Math.min(0.25, (timestampMs - this.tPrev) / 1000));
    this.tPrev = timestampMs;

    const dx = (value - this.xPrev) / dtSec;
    const aD = this.alpha(dtSec, this.dCutoff);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    this.dxPrev = dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = this.alpha(dtSec, cutoff);
    const xHat = aX * value + (1 - aX) * this.xPrev;
    this.xPrev = xHat;
    return xHat;
  }
}

class PointFilter2D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;

  constructor(minCutoff = 1.8, beta = 0.04) {
    this.fx = new OneEuroFilter1D(minCutoff, beta);
    this.fy = new OneEuroFilter1D(minCutoff, beta);
  }

  filter(point: Point, nowMs: number): Point {
    return {
      x: this.fx.filter(point.x, nowMs),
      y: this.fy.filter(point.y, nowMs),
    };
  }
}

/**
 * Extracts yaw, pitch, and roll (in radians) from MediaPipe's 4x4 column-major
 * facialTransformationMatrixes[i].data array.
 */
export function extractHeadPose(matrixData?: ArrayLike<number> | null): HeadPose3D | null {
  if (!matrixData || matrixData.length < 11) return null;
  const r00 = matrixData[0];
  const r01 = matrixData[4];
  const r02 = matrixData[8];
  const r11 = matrixData[5];
  const r20 = matrixData[2];
  const r21 = matrixData[6];
  const r22 = matrixData[10];
  if (
    !Number.isFinite(r00) || !Number.isFinite(r21) ||
    !Number.isFinite(r20) || !Number.isFinite(r22)
  ) {
    return null;
  }
  const clampedR21 = Math.max(-1, Math.min(1, -r21));
  const pitch = Math.asin(clampedR21);
  let yaw = 0;
  let roll = 0;
  if (Math.cos(pitch) > 0.001) {
    yaw = Math.atan2(r20, r22);
    roll = Math.atan2(r01, r11);
  } else {
    yaw = Math.atan2(-r02, r00);
    roll = 0;
  }
  return {
    yaw: Math.max(-1.25, Math.min(1.25, yaw)),
    pitch: Math.max(-1.0, Math.min(1.0, pitch)),
    roll: Math.max(-1.5, Math.min(1.5, roll)),
  };
}

interface FaceTrack {
  id: number;
  target: FaceAnchors;
  lastSeenMs: number;
  eyeL: PointFilter2D;
  eyeR: PointFilter2D;
  templeL: PointFilter2D;
  templeR: PointFilter2D;
  upperL: PointFilter2D;
  upperR: PointFilter2D;
  cheekL: PointFilter2D;
  cheekR: PointFilter2D;
  forehead: PointFilter2D;
  noseBridge: PointFilter2D;
  nose: PointFilter2D;
  yaw: OneEuroFilter1D;
  pitch: OneEuroFilter1D;
}

export class MultiFaceSmoother {
  private tracks: FaceTrack[] = [];
  private nextId = 1;

  clear(): void {
    this.tracks = [];
  }

  updateDetections(detections: readonly FaceAnchors[], nowMs: number, maxTracks = 4): void {
    const usedTrackIndices = new Set<number>();
    const unmatchedDetections: FaceAnchors[] = [];

    for (const det of detections) {
      let bestIdx = -1;
      let bestDist = 0.26;
      for (let i = 0; i < this.tracks.length; i++) {
        if (usedTrackIndices.has(i)) continue;
        const t = this.tracks[i];
        const d = Math.hypot(det.nose.x - t.target.nose.x, det.nose.y - t.target.nose.y);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        usedTrackIndices.add(bestIdx);
        this.tracks[bestIdx].target = det;
        this.tracks[bestIdx].lastSeenMs = nowMs;
      } else {
        unmatchedDetections.push(det);
      }
    }

    // Prune tracks that exceeded the 250ms grace period before adding new tracks
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= TRACKING_GRACE_MS);

    for (const det of unmatchedDetections) {
      if (this.tracks.length >= maxTracks) break;
      this.tracks.push({
        id: this.nextId++,
        target: det,
        lastSeenMs: nowMs,
        eyeL: new PointFilter2D(),
        eyeR: new PointFilter2D(),
        templeL: new PointFilter2D(),
        templeR: new PointFilter2D(),
        upperL: new PointFilter2D(),
        upperR: new PointFilter2D(),
        cheekL: new PointFilter2D(),
        cheekR: new PointFilter2D(),
        forehead: new PointFilter2D(),
        noseBridge: new PointFilter2D(),
        nose: new PointFilter2D(),
        yaw: new OneEuroFilter1D(1.4, 0.025),
        pitch: new OneEuroFilter1D(1.4, 0.025),
      });
    }
  }

  sampleSmoothed(nowMs: number): TrackedFace[] {
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= TRACKING_GRACE_MS);
    const out: TrackedFace[] = [];
    for (const t of this.tracks) {
      const f = t.target;
      out.push({
        id: t.id,
        eyes: [t.eyeL.filter(f.eyes[0], nowMs), t.eyeR.filter(f.eyes[1], nowMs)],
        temples: [t.templeL.filter(f.temples[0], nowMs), t.templeR.filter(f.temples[1], nowMs)],
        upperTemples: [t.upperL.filter(f.upperTemples[0], nowMs), t.upperR.filter(f.upperTemples[1], nowMs)],
        cheeks: [t.cheekL.filter(f.cheeks[0], nowMs), t.cheekR.filter(f.cheeks[1], nowMs)],
        forehead: t.forehead.filter(f.forehead, nowMs),
        noseBridge: t.noseBridge.filter(f.noseBridge, nowMs),
        nose: t.nose.filter(f.nose, nowMs),
        yaw: t.yaw.filter(f.yaw ?? 0, nowMs),
        pitch: t.pitch.filter(f.pitch ?? 0, nowMs),
      });
    }
    return out;
  }
}

interface HandTrack {
  id: number;
  wristTarget: Point;
  thumbTarget: Point;
  indexTarget: Point;
  palmTarget: Point;
  lastSeenMs: number;
  wristF: PointFilter2D;
  thumbF: PointFilter2D;
  indexF: PointFilter2D;
  palmF: PointFilter2D;
  trail: { x: number; y: number; time: number }[];
}

export class MultiHandSmoother {
  private tracks: HandTrack[] = [];
  private nextId = 1;

  clear(): void {
    this.tracks = [];
  }

  updateDetections(hands: readonly (readonly Point[])[], nowMs: number, maxTracks = 4): void {
    const used = new Set<number>();
    const unmatched: (readonly Point[])[] = [];

    for (const hand of hands) {
      const palm = hand[9] ?? hand[0];
      if (!palm) continue;
      let bestIdx = -1;
      let bestDist = 0.30;
      for (let i = 0; i < this.tracks.length; i++) {
        if (used.has(i)) continue;
        const d = Math.hypot(palm.x - this.tracks[i].palmTarget.x, palm.y - this.tracks[i].palmTarget.y);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        used.add(bestIdx);
        const t = this.tracks[bestIdx];
        t.wristTarget = hand[0] ?? palm;
        t.thumbTarget = hand[4] ?? palm;
        t.indexTarget = hand[8] ?? palm;
        t.palmTarget = palm;
        t.lastSeenMs = nowMs;
      } else {
        unmatched.push(hand);
      }
    }

    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= TRACKING_GRACE_MS);

    for (const hand of unmatched) {
      if (this.tracks.length >= maxTracks) break;
      const palm = hand[9] ?? hand[0];
      if (!palm) continue;
      this.tracks.push({
        id: this.nextId++,
        wristTarget: hand[0] ?? palm,
        thumbTarget: hand[4] ?? palm,
        indexTarget: hand[8] ?? palm,
        palmTarget: palm,
        lastSeenMs: nowMs,
        wristF: new PointFilter2D(2.0, 0.05),
        thumbF: new PointFilter2D(2.0, 0.05),
        indexF: new PointFilter2D(2.0, 0.05),
        palmF: new PointFilter2D(2.0, 0.05),
        trail: [],
      });
    }
  }

  sampleSmoothed(nowMs: number): TrackedHand[] {
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= TRACKING_GRACE_MS);
    const out: TrackedHand[] = [];
    for (const t of this.tracks) {
      const wrist = t.wristF.filter(t.wristTarget, nowMs);
      const thumbTip = t.thumbF.filter(t.thumbTarget, nowMs);
      const indexTip = t.indexF.filter(t.indexTarget, nowMs);
      const palmCenter = t.palmF.filter(t.palmTarget, nowMs);

      // Append trail sample if time or position moved noticeably
      const last = t.trail[t.trail.length - 1];
      if (
        !last ||
        nowMs - last.time >= 16 &&
        Math.hypot(palmCenter.x - last.x, palmCenter.y - last.y) > 0.004
      ) {
        t.trail.push({ x: palmCenter.x, y: palmCenter.y, time: nowMs });
        if (t.trail.length > HAND_TRAIL_MAX_POINTS) t.trail.shift();
      }
      while (t.trail.length > 0 && nowMs - t.trail[0].time > HAND_TRAIL_WINDOW_MS) {
        t.trail.shift();
      }

      out.push({ id: t.id, wrist, thumbTip, indexTip, palmCenter, trail: t.trail });
    }
    return out;
  }
}
