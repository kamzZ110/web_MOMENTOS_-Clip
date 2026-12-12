import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  faceAnchorsFromLandmarks,
  hasCameraFrame,
  type FaceAnchors,
  type Point,
  type TrackedFace,
} from '../../lib/cameraAccessories';
import {
  extractHeadPose,
  getTrackingProfile,
  MultiFaceSmoother,
  MultiHandSmoother,
  TRACKING_GRACE_MS,
  type TrackedHand,
} from '../../lib/trackingFilters';

const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface BlendshapeCategory { categoryName: string; score: number }
export interface FaceResult {
  faceLandmarks: Point[][];
  faceBlendshapes?: { categories: BlendshapeCategory[] }[];
  facialTransformationMatrixes?: { data: Float32Array | number[] }[];
}
export interface HandResult { landmarks: Point[][] }

interface Landmarker<T> {
  detectForVideo(image: HTMLCanvasElement, timestamp: number): T;
  close(): void;
}
type DelegateMode = 'GPU' | 'CPU';
interface TaskOptions {
  baseOptions: { modelAssetPath: string; delegate: DelegateMode };
  runningMode: 'VIDEO';
}
type VisionModule = {
  FilesetResolver: { forVisionTasks(url: string): Promise<unknown> };
  FaceLandmarker: {
    createFromOptions(fileset: unknown, options: TaskOptions & {
      numFaces: number;
      outputFaceBlendshapes: boolean;
      outputFacialTransformationMatrixes: boolean;
    }): Promise<Landmarker<FaceResult>>;
  };
  HandLandmarker: {
    createFromOptions(fileset: unknown, options: TaskOptions & { numHands: number }): Promise<Landmarker<HandResult>>;
  };
};

let visionAssets: Promise<{ vision: VisionModule; fileset: unknown }> | undefined;
let previousInitialization: Promise<void> = Promise.resolve();
let gpuBlocked = false;

function createTask<T>(
  isActive: () => boolean,
  create: (vision: VisionModule, fileset: unknown, delegate: DelegateMode) => Promise<Landmarker<T>>,
): Promise<{ tracker: Landmarker<T>; delegate: DelegateMode } | null> {
  const initialization = previousInitialization.then(async () => {
    if (!isActive()) return null;
    visionAssets ??= (async () => {
      const moduleUrl = VISION_URL + '/vision_bundle.mjs';
      const vision = await import(/* @vite-ignore */ moduleUrl) as VisionModule;
      return { vision, fileset: await vision.FilesetResolver.forVisionTasks(VISION_URL + '/wasm') };
    })().catch((error: unknown) => {
      visionAssets = undefined;
      throw error;
    });
    const { vision, fileset } = await visionAssets;
    if (!isActive()) return null;

    if (!gpuBlocked) {
      try {
        const tracker = await create(vision, fileset, 'GPU');
        return isActive() ? { tracker, delegate: 'GPU' as const } : (tracker.close(), null);
      } catch {
        // Automatic fallback to CPU when WebGL/GPU delegate fails (e.g., iOS Safari restrictions)
        gpuBlocked = true;
      }
    }
    const tracker = await create(vision, fileset, 'CPU');
    return isActive() ? { tracker, delegate: 'CPU' as const } : (tracker.close(), null);
  });
  previousInitialization = initialization.then(() => undefined, () => undefined);
  return initialization;
}

export type TrackingStatus = 'idle' | 'loading' | 'searching' | 'tracking' | 'unavailable';

export interface LandmarkSample<T> {
  result: T;
  aspect: number;
  time: number;
}

const MAX_LANDMARK_AGE_MS = 400;

function useVideoLandmarks<T>(
  videoRef: RefObject<HTMLVideoElement>,
  enabled: boolean,
  source: MediaStream | null,
  create: (vision: VisionModule, fileset: unknown, delegate: DelegateMode) => Promise<Landmarker<T>>,
  onResult: (result: T | null, nowMs: number) => boolean,
  retry: number,
) {
  const sample = useRef<LandmarkSample<T> | null>(null);
  const [status, setStatus] = useState<TrackingStatus>('idle');
  const processResult = useRef(onResult);
  processResult.current = onResult;

  useEffect(() => {
    sample.current = null;
    processResult.current(null, performance.now());
    if (!enabled) {
      setStatus('idle');
      return;
    }

    const profile = getTrackingProfile();
    let active = true;
    let animationFrame = 0;
    let tracker: Landmarker<T> | null = null;
    let activeDelegate: DelegateMode = gpuBlocked ? 'CPU' : 'GPU';
    let lastVideoTime = -1;
    let lastFrameAt = -Infinity;
    let lastTimestampMs = 0;
    let avgDetectMs = 15;
    let currentIntervalMs = profile.baseIntervalMs;
    let present = false;
    let lastPresentAt = -Infinity;
    let lastStatus: TrackingStatus = 'loading';
    let rebuildingCpu = false;

    const input = document.createElement('canvas');
    const inputContext = input.getContext('2d', { willReadFrequently: false });
    if (!inputContext) {
      setStatus('unavailable');
      return;
    }
    setStatus(lastStatus);

    const updateStatus = (next: TrackingStatus) => {
      if (lastStatus !== next) {
        lastStatus = next;
        setStatus(next);
      }
    };
    const clearSample = (nowMs: number) => {
      sample.current = null;
      processResult.current(null, nowMs);
      present = false;
    };
    const loadingTimeout = window.setTimeout(() => updateStatus('unavailable'), 20000);

    const track = (now: number) => {
      const video = videoRef.current;
      try {
        if (hasCameraFrame(video) && !video.paused) {
          const isLiveStream = Boolean(video.srcObject);
          const hasNewFrame = isLiveStream || lastVideoTime !== video.currentTime;
          if (hasNewFrame && now - lastFrameAt >= currentIntervalMs && tracker) {
            lastVideoTime = video.currentTime;
            lastFrameAt = now;
            const scale = Math.min(1, profile.longEdge / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.max(1, Math.round(video.videoWidth * scale));
            const height = Math.max(1, Math.round(video.videoHeight * scale));
            if (input.width !== width) input.width = width;
            if (input.height !== height) input.height = height;
            inputContext.drawImage(video, 0, 0, width, height);

            const ts = Math.max(lastTimestampMs + 1, Math.round(now));
            lastTimestampMs = ts;

            const t0 = performance.now();
            const result = tracker.detectForVideo(input, ts);
            const detectMs = performance.now() - t0;

            // Adaptive throttle: relax interval on slow devices (>45ms) to prevent lag/heat
            avgDetectMs = avgDetectMs * 0.7 + detectMs * 0.3;
            if (avgDetectMs > 45) {
              currentIntervalMs = Math.min(profile.maxIntervalMs, Math.max(85, Math.round(avgDetectMs * 2)));
            } else if (avgDetectMs < 25) {
              currentIntervalMs = Math.max(profile.baseIntervalMs, currentIntervalMs - 5);
            }

            sample.current = { result, aspect: width / height, time: now };
            present = processResult.current(result, now);
            if (present) lastPresentAt = now;
          } else if (now - lastFrameAt > MAX_LANDMARK_AGE_MS) {
            clearSample(now);
          }
        } else {
          clearSample(now);
          lastVideoTime = -1;
        }
        const withinGrace = present || (now - lastPresentAt <= TRACKING_GRACE_MS);
        updateStatus(withinGrace ? 'tracking' : 'searching');
        animationFrame = window.requestAnimationFrame(track);
      } catch {
        tracker?.close();
        tracker = null;
        // If GPU runtime error (e.g. WebGL context lost), transparently fall back to CPU once
        if (activeDelegate === 'GPU' && !rebuildingCpu && active) {
          rebuildingCpu = true;
          gpuBlocked = true;
          activeDelegate = 'CPU';
          void createTask(() => active, create).then((rebuilt) => {
            rebuildingCpu = false;
            if (!active || !rebuilt) {
              rebuilt?.tracker.close();
              if (active) updateStatus('unavailable');
              return;
            }
            tracker = rebuilt.tracker;
            activeDelegate = rebuilt.delegate;
            lastTimestampMs = 0;
            animationFrame = window.requestAnimationFrame(track);
          }).catch(() => {
            rebuildingCpu = false;
            if (active) updateStatus('unavailable');
          });
          return;
        }
        clearSample(now);
        updateStatus('unavailable');
      }
    };

    void createTask(() => active, create).then((created) => {
      if (!active) {
        created?.tracker.close();
        return;
      }
      window.clearTimeout(loadingTimeout);
      if (created) {
        tracker = created.tracker;
        activeDelegate = created.delegate;
        animationFrame = window.requestAnimationFrame(track);
      }
    }).catch(() => {
      if (!active) return;
      window.clearTimeout(loadingTimeout);
      updateStatus('unavailable');
    });

    return () => {
      active = false;
      window.clearTimeout(loadingTimeout);
      window.cancelAnimationFrame(animationFrame);
      tracker?.close();
      clearSample(performance.now());
    };
  }, [enabled, source, videoRef, create, retry]);

  return { sample, status };
}

const createFace = (vision: VisionModule, fileset: unknown, delegate: DelegateMode) => {
  const { numFaces } = getTrackingProfile();
  return vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: FACE_MODEL, delegate },
    runningMode: 'VIDEO',
    numFaces,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
};

const createHand = (vision: VisionModule, fileset: unknown, delegate: DelegateMode) => {
  const { numHands } = getTrackingProfile();
  return vision.HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: HAND_MODEL, delegate },
    runningMode: 'VIDEO',
    numHands,
  });
};

export function useFaceAccessoryTracking(
  videoRef: RefObject<HTMLVideoElement>,
  enabled: boolean,
  source: MediaStream | null = null,
  retry = 0,
) {
  const smootherRef = useRef<MultiFaceSmoother | null>(null);
  if (!smootherRef.current) smootherRef.current = new MultiFaceSmoother();
  const face = useRef<FaceAnchors | null>(null);
  const faces = useRef<TrackedFace[]>([]);

  const tracking = useVideoLandmarks(videoRef, enabled, source, createFace, (result, nowMs) => {
    const smoother = smootherRef.current!;
    if (!result) {
      smoother.clear();
      face.current = null;
      faces.current = [];
      return false;
    }
    const { numFaces } = getTrackingProfile();
    const detected: FaceAnchors[] = [];
    for (let i = 0; i < result.faceLandmarks.length; i++) {
      const landmarks = result.faceLandmarks[i];
      const matrixData = result.facialTransformationMatrixes?.[i]?.data;
      const pose3D = extractHeadPose(matrixData);
      const anchors = faceAnchorsFromLandmarks(landmarks, pose3D);
      if (anchors) detected.push(anchors);
    }
    smoother.updateDetections(detected, nowMs, numFaces);
    const smoothed = smoother.sampleSmoothed(nowMs);
    faces.current = smoothed;
    face.current = smoothed[0] ?? null;
    return detected.length > 0;
  }, retry);

  const getFaces = useCallback((nowMs = performance.now()): TrackedFace[] => {
    const smoother = smootherRef.current;
    if (!smoother) return faces.current;
    const smoothed = smoother.sampleSmoothed(nowMs);
    faces.current = smoothed;
    face.current = smoothed[0] ?? null;
    return smoothed;
  }, []);

  return { face, faces, getFaces, ...tracking };
}

export function useHandTracking(
  videoRef: RefObject<HTMLVideoElement>,
  enabled: boolean,
  source: MediaStream | null = null,
  retry = 0,
) {
  const smootherRef = useRef<MultiHandSmoother | null>(null);
  if (!smootherRef.current) smootherRef.current = new MultiHandSmoother();
  const hands = useRef<TrackedHand[]>([]);

  const tracking = useVideoLandmarks(videoRef, enabled, source, createHand, (result, nowMs) => {
    const smoother = smootherRef.current!;
    if (!result) {
      smoother.clear();
      hands.current = [];
      return false;
    }
    const { numHands } = getTrackingProfile();
    smoother.updateDetections(result.landmarks, nowMs, numHands);
    hands.current = smoother.sampleSmoothed(nowMs);
    return result.landmarks.length > 0;
  }, retry);

  const getHands = useCallback((nowMs = performance.now()): TrackedHand[] => {
    const smoother = smootherRef.current;
    if (!smoother) return hands.current;
    const smoothed = smoother.sampleSmoothed(nowMs);
    hands.current = smoothed;
    return smoothed;
  }, []);

  return { hands, getHands, ...tracking };
}
