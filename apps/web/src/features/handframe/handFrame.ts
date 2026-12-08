import type { HandFrameFilterId, HandFrameGeometry } from '@momentos/shared';
import { cameraCoverCrop, type Point } from '../../lib/cameraAccessories';
import { applyHandFrameFilter, placeStyledFrame } from './handFrameEffects';

export const WIDTH = 1280;
export const HEIGHT = 720;
export const MAX_SLOTS = 2;
export const HOLD_LOCK_MS = 2000;
export const GRACE_MS = 260;

export const INITIAL: HandFrameGeometry = {
  x: WIDTH / 2,
  y: HEIGHT / 2,
  w: 440,
  h: 270,
  angle: 0,
};

export type Frame = HandFrameGeometry;
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function fitFrame(f: Frame): Frame {
  const safeW = clamp(f.w, 120, WIDTH - 24);
  const safeH = clamp(f.h, 90, HEIGHT - 24);
  const c = Math.abs(Math.cos(f.angle));
  const s = Math.abs(Math.sin(f.angle));
  const halfW = (safeW * c + safeH * s) / 2;
  const halfH = (safeW * s + safeH * c) / 2;
  const scale = Math.min(1, (WIDTH - 16) / (2 * halfW), (HEIGHT - 16) / (2 * halfH));
  return {
    x: clamp(f.x, halfW * scale + 8, WIDTH - halfW * scale - 8),
    y: clamp(f.y, halfH * scale + 8, HEIGHT - halfH * scale - 8),
    w: safeW * scale,
    h: safeH * scale,
    angle: clamp(f.angle, -0.65, 0.65),
  };
}

export function lerpFrame(current: Frame, target: Frame, alpha: number): Frame {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dw = target.w - current.w;
  const dh = target.h - current.h;
  const da = target.angle - current.angle;
  if (
    Math.abs(dx) < 1.5 &&
    Math.abs(dy) < 1.5 &&
    Math.abs(dw) < 1.5 &&
    Math.abs(dh) < 1.5 &&
    Math.abs(da) < 0.005
  ) {
    return current;
  }
  const t = clamp(alpha, 0.05, 1);
  return fitFrame({
    x: current.x + dx * t,
    y: current.y + dy * t,
    w: current.w + dw * t,
    h: current.h + dh * t,
    angle: current.angle + da * t,
  });
}

export function readHands(hands: Point[][], sourceWidth: number, sourceHeight: number) {
  if (hands.length !== 2 || !sourceWidth || !sourceHeight) return null;
  const box = cameraCoverCrop(sourceWidth, sourceHeight, { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  const project = (p: Point) => ({
    x: WIDTH * (1 - (p.x * sourceWidth - box.x) / box.width),
    y: HEIGHT * (p.y * sourceHeight - box.y) / box.height,
  });
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  if (!hands.every((hand) => [4, 5, 8, 17].every((i) => hand[i] && Number.isFinite(hand[i].x) && Number.isFinite(hand[i].y)))) {
    return null;
  }
  const ends = hands.map((hand) => {
    const thumb = project(hand[4]);
    const tip = project(hand[8]);
    const span = distance(thumb, tip);
    return {
      x: (thumb.x + tip.x) / 2,
      y: (thumb.y + tip.y) / 2,
      open: span,
      pinch: span / Math.max(1, distance(project(hand[5]), project(hand[17]))),
    };
  }).sort((a, b) => a.x - b.x);
  const [a, b] = ends;
  const w = distance(a, b);
  if (w < WIDTH * 0.13) return null;
  const h = clamp((a.open + b.open) * 0.95, w * 0.42, w * 0.95);
  return {
    frame: fitFrame({
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      w,
      h,
      angle: clamp(Math.atan2(b.y - a.y, b.x - a.x), -0.65, 0.65),
    }),
    pinch: Math.min(a.pinch, b.pinch),
  };
}

export function stable(a: Frame, b: Frame) {
  return (
    Math.hypot(a.x - b.x, a.y - b.y) < 22 &&
    Math.abs(a.w - b.w) < 30 &&
    Math.abs(a.h - b.h) < 26 &&
    Math.abs(a.angle - b.angle) < 0.095
  );
}

export function surface(w = WIDTH, h = HEIGHT) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
}

export function readCamera(canvas: HTMLCanvasElement, video: HTMLVideoElement) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const box = cameraCoverCrop(video.videoWidth, video.videoHeight, { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  c.save();
  c.translate(WIDTH, 0);
  c.scale(-1, 1);
  c.drawImage(video, box.x, box.y, box.width, box.height, 0, 0, WIDTH, HEIGHT);
  c.restore();
}

export function extractRawCrop(raw: HTMLCanvasElement, crop: HTMLCanvasElement, f: Frame) {
  const w = Math.max(2, Math.round(f.w));
  const h = Math.max(2, Math.round(f.h));
  if (crop.width !== w) crop.width = w;
  if (crop.height !== h) crop.height = h;
  const c = crop.getContext('2d');
  if (!c) return;
  c.save();
  c.clearRect(0, 0, w, h);
  c.translate(w / 2, h / 2);
  c.rotate(-f.angle);
  c.translate(-f.x, -f.y);
  c.drawImage(raw, 0, 0);
  c.restore();
}

export function exposeCrop(raw: HTMLCanvasElement, crop: HTMLCanvasElement, f: Frame, filterId: HandFrameFilterId) {
  extractRawCrop(raw, crop, f);
  applyHandFrameFilter(crop, filterId);
}

export function placeCrop(ctx: CanvasRenderingContext2D, crop: HTMLCanvasElement, f: Frame) {
  placeStyledFrame(ctx, crop, f);
}
