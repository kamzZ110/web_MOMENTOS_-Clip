import type { BoothMode, CameraAccessoryId, RoomCapacity } from '@momentos/shared';
import type { HeadPose3D } from './trackingFilters';

export interface Point { x: number; y: number }

export interface FaceAnchors {
  eyes: readonly [Point, Point];
  temples: readonly [Point, Point];
  upperTemples: readonly [Point, Point];
  cheeks: readonly [Point, Point];
  forehead: Point;
  noseBridge: Point;
  nose: Point;
  yaw?: number;
  pitch?: number;
}

export interface TrackedFace extends FaceAnchors {
  id: number;
}

export interface CameraBox { x: number; y: number; width: number; height: number }

const SPRITE_CACHE = new Map<string, HTMLCanvasElement>();

function getCachedSprite(
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement | null {
  const existing = SPRITE_CACHE.get(key);
  if (existing) return existing;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw(ctx);
  SPRITE_CACHE.set(key, canvas);
  return canvas;
}

function drawCachedSprite(
  ctx: CanvasRenderingContext2D,
  key: string,
  width: number,
  height: number,
  ox: number,
  oy: number,
  draw: (spriteCtx: CanvasRenderingContext2D) => void,
  pixelated = false,
) {
  const sprite = getCachedSprite(key, width, height, (sCtx) => {
    sCtx.save();
    sCtx.translate(ox, oy);
    draw(sCtx);
    sCtx.restore();
  });
  if (!sprite) return;
  const prevSmooth = ctx.imageSmoothingEnabled;
  if (pixelated) ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sprite, -ox / 2, -oy / 2, width / 2, height / 2);
  if (pixelated) ctx.imageSmoothingEnabled = prevSmooth;
}

export function flipbookCameraBoxes(width: number, height: number, mode: BoothMode, localOnRight: boolean) {
  if (mode === 'solo') return { local: { x: 0, y: 0, width, height }, remote: null };
  const half = width / 2;
  const left = { x: 0, y: 0, width: half, height };
  const right = { ...left, x: half };
  return localOnRight ? { local: right, remote: left } : { local: left, remote: right };
}

export function classicSlotCameraBox(
  width: number,
  height: number,
  mode: BoothMode,
  roomCapacity: RoomCapacity,
  slotIndex: number
): CameraBox {
  if (mode === 'solo') return { x: 0, y: 0, width, height };
  if (roomCapacity === 4) {
    const halfW = width / 2;
    const halfH = height / 2;
    const col = slotIndex % 2;
    const row = Math.floor(slotIndex / 2);
    return { x: col * halfW, y: row * halfH, width: halfW, height: halfH };
  }
  const halfW = width / 2;
  return { x: slotIndex === 1 ? halfW : 0, y: 0, width: halfW, height };
}

export function hasCameraFrame(video: HTMLVideoElement | null): video is HTMLVideoElement {
  return !!video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0;
}

export function cameraCoverCrop(sourceWidth: number, sourceHeight: number, box: CameraBox) {
  const scale = Math.max(box.width / sourceWidth, box.height / sourceHeight);
  const width = box.width / scale;
  const height = box.height / scale;
  return { x: (sourceWidth - width) / 2, y: (sourceHeight - height) / 2, width, height };
}

function isFinitePoint(point: Point | undefined): point is Point {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function faceAnchorsFromLandmarks(
  points: readonly Point[],
  pose3D?: HeadPose3D | null,
): FaceAnchors | null {
  const outerLeft = points[33];
  const innerLeft = points[133];
  const innerRight = points[362];
  const outerRight = points[263];
  const leftTemple = points[234];
  const rightTemple = points[454];
  const upperLeft = points[103];
  const upperRight = points[332];
  const forehead = points[10];
  const nose = points[1];
  if (
    !isFinitePoint(outerLeft) || !isFinitePoint(innerLeft) ||
    !isFinitePoint(innerRight) || !isFinitePoint(outerRight) ||
    !isFinitePoint(leftTemple) || !isFinitePoint(rightTemple) ||
    !isFinitePoint(upperLeft) || !isFinitePoint(upperRight) ||
    !isFinitePoint(forehead) || !isFinitePoint(nose)
  ) {
    return null;
  }

  const eyeL = midpoint(outerLeft, innerLeft);
  const eyeR = midpoint(innerRight, outerRight);
  const eyeCenter = midpoint(eyeL, eyeR);

  const rawCheekL = points[205];
  const rawCheekR = points[425];
  const cheekL = isFinitePoint(rawCheekL)
    ? rawCheekL
    : { x: leftTemple.x * 0.42 + nose.x * 0.58, y: eyeL.y * 0.35 + nose.y * 0.65 };
  const cheekR = isFinitePoint(rawCheekR)
    ? rawCheekR
    : { x: rightTemple.x * 0.42 + nose.x * 0.58, y: eyeR.y * 0.35 + nose.y * 0.65 };

  const rawBridge = points[6];
  const noseBridge = isFinitePoint(rawBridge) ? rawBridge : midpoint(eyeCenter, nose);

  const faceW = Math.hypot(rightTemple.x - leftTemple.x, rightTemple.y - leftTemple.y);
  const fallbackYaw = faceW > 0.001
    ? Math.max(-1.1, Math.min(1.1, ((nose.x - (leftTemple.x + rightTemple.x) / 2) / faceW) * 2.2))
    : 0;

  return {
    eyes: [eyeL, eyeR],
    temples: [leftTemple, rightTemple],
    upperTemples: [upperLeft, upperRight],
    cheeks: [cheekL, cheekR],
    forehead,
    noseBridge,
    nose,
    yaw: pose3D ? pose3D.yaw : fallbackYaw,
    pitch: pose3D ? pose3D.pitch : 0,
  };
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function drawCameraAccessory(
  ctx: CanvasRenderingContext2D,
  id: CameraAccessoryId,
  face: FaceAnchors,
  timeMs: number,
  reducedMotion = false,
) {
  if (id === 'none') return;
  const [leftEye, rightEye] = face.eyes;
  const eyeDistance = distance(leftEye, rightEye);
  const faceWidth = distance(...face.temples);
  if (eyeDistance < 3 || faceWidth < 5) return;

  const tilt = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const eyeCenter = midpoint(leftEye, rightEye);
  const yaw = face.yaw ?? 0;
  const pitch = face.pitch ?? 0;
  const yawCos = Math.max(0.45, Math.cos(yaw));
  const yawSin = Math.sin(yaw);
  const pitchOffset = Math.sin(pitch) * faceWidth * 0.08;
  const baseScale = faceWidth / 110;
  const animTime = reducedMotion ? 0 : timeMs;

  // Dual-sided ear / horn / headphone / cheek items with 2.5D depth foreshortening
  if (id === 'cat-ears') {
    drawAtAnchor25D(ctx, face.upperTemples[0], tilt, baseScale * (1 - yawSin * 0.16), baseScale, () => drawCatEar(ctx, -1));
    drawAtAnchor25D(ctx, face.upperTemples[1], tilt, baseScale * (1 + yawSin * 0.16), baseScale, () => drawCatEar(ctx, 1));
    return;
  }

  if (id === 'bunny-ears') {
    drawAtAnchor25D(ctx, face.upperTemples[0], tilt, baseScale * (1 - yawSin * 0.16), baseScale, () =>
      drawBunnyEar(ctx, -1, false, animTime, tilt)
    );
    drawAtAnchor25D(ctx, face.upperTemples[1], tilt, baseScale * (1 + yawSin * 0.16), baseScale, () =>
      drawBunnyEar(ctx, 1, true, animTime, tilt)
    );
    return;
  }

  if (id === 'bear-ears') {
    const bandCenter = { x: face.forehead.x, y: face.forehead.y - faceWidth * 0.06 + pitchOffset * 0.4 };
    drawAtAnchor25D(ctx, bandCenter, tilt, baseScale * yawCos, baseScale, () => drawBearHeadband(ctx));
    drawAtAnchor25D(ctx, face.upperTemples[0], tilt, baseScale * (1 - yawSin * 0.16), baseScale, () => drawBearEar(ctx, -1));
    drawAtAnchor25D(ctx, face.upperTemples[1], tilt, baseScale * (1 + yawSin * 0.16), baseScale, () => drawBearEar(ctx, 1));
    return;
  }

  if (id === 'devil-horns') {
    drawAtAnchor25D(ctx, face.upperTemples[0], tilt, baseScale * (1 - yawSin * 0.18), baseScale, () => drawDevilHorn(ctx, -1));
    drawAtAnchor25D(ctx, face.upperTemples[1], tilt, baseScale * (1 + yawSin * 0.18), baseScale, () => drawDevilHorn(ctx, 1));
    return;
  }

  if (id === 'cheek-blush') {
    const leftScaleX = baseScale * Math.max(0.45, 1 - yawSin * 0.35);
    const rightScaleX = baseScale * Math.max(0.45, 1 + yawSin * 0.35);
    drawAtAnchor25D(ctx, face.cheeks[0], tilt, leftScaleX, baseScale, () => drawCheekBlush(ctx, -1));
    drawAtAnchor25D(ctx, face.cheeks[1], tilt, rightScaleX, baseScale, () => drawCheekBlush(ctx, 1));
    return;
  }

  if (id === 'y2k-headphones') {
    const bandAnchor = { x: face.forehead.x, y: face.forehead.y - faceWidth * 0.05 + pitchOffset * 0.5 };
    drawAtAnchor25D(ctx, bandAnchor, tilt, baseScale * yawCos, baseScale, () => drawY2kHeadband(ctx));
    const leftDepth = Math.max(0.5, 1 - yawSin * 0.28);
    const rightDepth = Math.max(0.5, 1 + yawSin * 0.28);
    const leftCup = { x: face.temples[0].x - yawSin * faceWidth * 0.06, y: face.temples[0].y + faceWidth * 0.05 };
    const rightCup = { x: face.temples[1].x - yawSin * faceWidth * 0.06, y: face.temples[1].y + faceWidth * 0.05 };
    drawAtAnchor25D(ctx, leftCup, tilt, baseScale * leftDepth, baseScale * (0.9 + leftDepth * 0.1), () => drawY2kEarcup(ctx, -1));
    drawAtAnchor25D(ctx, rightCup, tilt, baseScale * rightDepth, baseScale * (0.9 + rightDepth * 0.1), () => drawY2kEarcup(ctx, 1));
    return;
  }

  const isGlasses = id === 'star-glasses' || id === 'clear-glasses' || id === 'oval-sunglasses'
    || id === 'heart-glasses' || id === 'pixel-shades';
  const anchor = isGlasses ? eyeCenter
    : id === 'clown-nose' ? face.nose
    : id === 'kawaii-bandaid' ? face.noseBridge
    : id === 'hair-bow' ? face.upperTemples[1]
    : { x: face.forehead.x + yawSin * faceWidth * 0.06, y: face.forehead.y + pitchOffset };

  const scaleY = isGlasses ? eyeDistance / 54 : baseScale;
  const scaleX = isGlasses ? scaleY * Math.max(0.58, yawCos)
    : id === 'kawaii-bandaid' ? baseScale * Math.max(0.55, yawCos)
    : id === 'daisy-crown' || id === 'santa-hat' || id === 'knit-beanie' ? baseScale * Math.max(0.65, yawCos)
    : scaleY;

  drawAtAnchor25D(ctx, anchor, tilt, scaleX, scaleY, () => {
    switch (id) {
      case 'santa-hat': drawSantaHat(ctx, animTime); break;
      case 'star-glasses': drawStarGlasses(ctx); break;
      case 'clown-nose': drawClownNose(ctx); break;
      case 'clear-glasses': drawGlasses(ctx, false); break;
      case 'oval-sunglasses': drawGlasses(ctx, true); break;
      case 'knit-beanie': drawBeanie(ctx); break;
      case 'hair-bow': drawHairBow(ctx); break;
      case 'floating-love': drawAboveHead(ctx, animTime, true); break;
      case 'star-sparkle': drawAboveHead(ctx, animTime, false); break;
      case 'heart-glasses': drawHeartGlasses(ctx); break;
      case 'pixel-shades': drawPixelShades(ctx); break;
      case 'daisy-crown': drawDaisyCrown(ctx); break;
      case 'kawaii-bandaid': drawKawaiiBandaid(ctx); break;
      case 'angel-halo': drawAngelHalo(ctx, animTime); break;
    }
  });
}

function drawAtAnchor25D(
  ctx: CanvasRenderingContext2D,
  anchor: Point,
  tilt: number,
  scaleX: number,
  scaleY: number,
  draw: () => void,
) {
  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(tilt);
  ctx.scale(scaleX, scaleY);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw();
  ctx.restore();
}

export function drawTrackedCameraAccessory(
  ctx: CanvasRenderingContext2D,
  id: CameraAccessoryId,
  faceOrFaces: FaceAnchors | readonly FaceAnchors[] | null,
  sourceWidth: number,
  sourceHeight: number,
  box: CameraBox,
  mirror: boolean,
  timeMs: number,
  reducedMotion = false,
) {
  if (id === 'none' || !faceOrFaces || !sourceWidth || !sourceHeight) return;
  const faces = Array.isArray(faceOrFaces) ? faceOrFaces : [faceOrFaces];
  if (faces.length === 0) return;

  const crop = cameraCoverCrop(sourceWidth, sourceHeight, box);
  const project = (point: Point): Point => ({
    x: (point.x * sourceWidth - crop.x) / crop.width * box.width,
    y: (point.y * sourceHeight - crop.y) / crop.height * box.height,
  });

  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.translate(box.x + (mirror ? box.width : 0), box.y);
  if (mirror) ctx.scale(-1, 1);

  for (const face of faces) {
    const nose = project(face.nose);
    if (nose.x < -box.width * 0.15 || nose.x > box.width * 1.15 || nose.y < -box.height * 0.15 || nose.y > box.height * 1.15) {
      continue;
    }
    const cheeks = face.cheeks
      ? [project(face.cheeks[0]), project(face.cheeks[1])] as const
      : [
          project({ x: face.temples[0].x * 0.42 + face.nose.x * 0.58, y: face.eyes[0].y * 0.35 + face.nose.y * 0.65 }),
          project({ x: face.temples[1].x * 0.42 + face.nose.x * 0.58, y: face.eyes[1].y * 0.35 + face.nose.y * 0.65 }),
        ] as const;
    const noseBridge = face.noseBridge
      ? project(face.noseBridge)
      : midpoint(midpoint(project(face.eyes[0]), project(face.eyes[1])), nose);

    drawCameraAccessory(ctx, id, {
      eyes: [project(face.eyes[0]), project(face.eyes[1])],
      temples: [project(face.temples[0]), project(face.temples[1])],
      upperTemples: [project(face.upperTemples[0]), project(face.upperTemples[1])],
      cheeks,
      forehead: project(face.forehead),
      noseBridge,
      nose,
      yaw: face.yaw ?? 0,
      pitch: face.pitch ?? 0,
    }, timeMs, reducedMotion);
  }
  ctx.restore();
}

// ============================================================================
// EXISTING 10 ACCESSORIES
// ============================================================================

function drawSantaHat(ctx: CanvasRenderingContext2D, timeMs: number) {
  const sway = timeMs > 0 ? Math.sin(timeMs / 230) * 3 : 0;
  ctx.beginPath();
  ctx.moveTo(-57, 4);
  ctx.bezierCurveTo(-43, -24, -29, -66, 6, -73);
  ctx.bezierCurveTo(31, -79, 51, -57, 61, -36 + sway);
  ctx.bezierCurveTo(47, -39 + sway, 40, -38, 34, -32);
  ctx.lineTo(49, -1);
  ctx.closePath();
  ctx.fillStyle = '#c52f4c';
  ctx.fill();
  ctx.strokeStyle = '#781e37';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-39, -19);
  ctx.bezierCurveTo(-29, -43, -17, -58, 0, -63);
  ctx.strokeStyle = '#f86a79';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-3, 1, 58, 12, -0.055, 0, Math.PI * 2);
  ctx.fillStyle = '#fff9f2';
  ctx.fill();
  ctx.strokeStyle = '#e2c9cb';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(61, -34 + sway, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawCatEar(ctx: CanvasRenderingContext2D, side: -1 | 1) {
  ctx.scale(side, 1);
  drawCachedSprite(ctx, 'cat-ear', 120, 140, 60, 110, (s) => {
    s.scale(2, 2);
    s.beginPath();
    s.moveTo(-19, 0);
    s.quadraticCurveTo(-2, -42, 17, -47);
    s.quadraticCurveTo(27, -32, 20, 10);
    s.closePath();
    s.fillStyle = '#392937';
    s.fill();
    s.beginPath();
    s.moveTo(-5, -2);
    s.quadraticCurveTo(4, -26, 14, -33);
    s.quadraticCurveTo(19, -21, 15, 1);
    s.closePath();
    s.fillStyle = '#f2a4be';
    s.fill();
  });
}

function drawStarGlasses(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'star-glasses', 260, 140, 130, 70, (s) => {
    s.scale(2, 2);
    s.beginPath();
    s.moveTo(-13, 0);
    s.quadraticCurveTo(0, -6, 13, 0);
    s.strokeStyle = '#3e2850';
    s.lineWidth = 4;
    s.stroke();
    for (const center of [-27, 27]) {
      s.beginPath();
      for (let i = 0; i < 10; i += 1) {
        const angle = i * Math.PI / 5 - Math.PI / 2;
        const radius = i % 2 === 0 ? 24 : 13.5;
        const x = center + Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        if (i === 0) s.moveTo(x, y);
        else s.lineTo(x, y);
      }
      s.closePath();
      s.strokeStyle = '#3e2850';
      s.lineWidth = 6;
      s.stroke();
      s.fillStyle = '#f9d27337';
      s.fill();
      s.strokeStyle = '#ffd36c';
      s.lineWidth = 3;
      s.stroke();
    }
  });
}

function drawClownNose(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'clown-nose', 72, 72, 36, 36, (s) => {
    s.scale(2, 2);
    const gradient = s.createRadialGradient(-5, -7, 1, 1, 1, 16);
    gradient.addColorStop(0, '#ff9a9f');
    gradient.addColorStop(0.52, '#e83855');
    gradient.addColorStop(1, '#a31538');
    s.beginPath();
    s.ellipse(0, 0, 13, 11, 0, 0, Math.PI * 2);
    s.fillStyle = gradient;
    s.fill();
  });
}

function drawGlasses(ctx: CanvasRenderingContext2D, dark: boolean) {
  drawCachedSprite(ctx, dark ? 'oval-sunglasses' : 'clear-glasses', 260, 110, 130, 55, (s) => {
    s.scale(2, 2);
    s.strokeStyle = dark ? '#2a2021' : '#f4e3df';
    s.lineWidth = dark ? 4 : 4.8;
    s.beginPath();
    s.moveTo(-10, -1);
    s.quadraticCurveTo(0, -8, 10, -1);
    s.moveTo(-44, -2); s.lineTo(-54, -7);
    s.moveTo(44, -2); s.lineTo(54, -7);
    s.stroke();
    for (const x of [-27, 27]) {
      s.beginPath();
      if (dark) s.ellipse(x, 0, 20, 12, 0, 0, Math.PI * 2);
      else s.roundRect(x - 19, -13, 38, 26, 7);
      const lens = s.createLinearGradient(x, -13, x + 8, 13);
      lens.addColorStop(0, dark ? '#4c393b' : '#fff4f035');
      lens.addColorStop(1, dark ? '#201c24' : '#e9cbd11c');
      s.fillStyle = lens;
      s.fill();
      if (!dark) {
        s.strokeStyle = '#8f7377';
        s.lineWidth = 6;
        s.stroke();
        s.strokeStyle = '#f4e3df';
        s.lineWidth = 3.2;
      }
      s.stroke();
      s.beginPath();
      s.moveTo(x - 11, -6);
      s.quadraticCurveTo(x - 6, -9, x - 1, -8);
      s.strokeStyle = dark ? '#e5d0cf75' : '#ffffffd0';
      s.lineWidth = 1.6;
      s.stroke();
      s.strokeStyle = '#2a2021';
      s.lineWidth = 4;
    }
  });
}

function drawBeanie(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'knit-beanie', 280, 200, 140, 155, (s) => {
    s.scale(2, 2);
    const cloth = s.createLinearGradient(-48, -55, 50, 18);
    cloth.addColorStop(0, '#38536e');
    cloth.addColorStop(1, '#1a2a42');
    s.beginPath();
    s.moveTo(-57, 6);
    s.bezierCurveTo(-57, -36, -39, -68, -5, -68);
    s.bezierCurveTo(37, -67, 56, -32, 59, 6);
    s.closePath();
    s.fillStyle = cloth;
    s.fill();
    s.lineWidth = 2;
    s.strokeStyle = '#172437';
    s.stroke();
    s.beginPath();
    s.roundRect(-59, -6, 120, 21, 8);
    s.fillStyle = '#304963';
    s.fill();
    s.stroke();
    s.lineWidth = 1;
    for (let x = -51; x <= 53; x += 5) {
      s.beginPath();
      s.moveTo(x, -3);
      s.lineTo(x + 1, 12);
      s.stroke();
    }
  });
}

function drawHairBow(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'hair-bow', 150, 140, 75, 85, (s) => {
    s.scale(2, 2);
    s.rotate(0.26);
    s.translate(4, -15);
    s.fillStyle = '#de789f';
    s.strokeStyle = '#9b4267';
    s.lineWidth = 1.8;
    for (const side of [-1, 1]) {
      s.beginPath();
      s.moveTo(0, 0);
      s.bezierCurveTo(side * 23, -26, side * 29, -12, side * 21, 12);
      s.quadraticCurveTo(side * 14, 16, 0, 2);
      s.fill();
      s.stroke();
      s.beginPath();
      s.moveTo(0, 0);
      s.lineTo(side * 20, 22);
      s.lineTo(side * 9, 20);
      s.lineTo(side * 7, 25);
      s.closePath();
      s.fill();
      s.stroke();
    }
    drawGem(s, 0, 1, 5, '#ad4d77', '#f5a8c8');
  });
}

const ABOVE_HEAD_LANES = [-51, -29, -10, 15, 35, 55, 0, -42, 46];
const HEART_COLORS = ['#ed5994', '#f783ae', '#f36285', '#d954a5'];

function drawAboveHead(ctx: CanvasRenderingContext2D, timeMs: number, hearts: boolean) {
  const count = hearts ? 7 : ABOVE_HEAD_LANES.length;
  for (let index = 0; index < count; index++) {
    const duration = (hearts ? 1980 : 1320) + (index % 3) * 110;
    const phase = timeMs > 0 ? (timeMs / duration + index / count) % 1 : ((index + 0.5) / count);
    const rise = hearts ? 31 : 11;
    const bob = timeMs > 0 ? Math.sin(phase * Math.PI * 2 + index) : 0;
    const baseSize = index < 6 ? 7 + (index % 3) * 2 : 4.5;
    const size = baseSize * (0.53 + 0.47 * Math.sin(phase * Math.PI));

    ctx.save();
    ctx.globalAlpha *= Math.min(1, phase * 7, (1 - phase) * 5);
    ctx.translate(ABOVE_HEAD_LANES[index] + bob * 6, -24 - (index % 3) * 9 - phase * rise);
    ctx.rotate(hearts ? bob * 0.32 : index * 0.25 + phase * 0.7);
    ctx.beginPath();
    if (hearts) {
      ctx.moveTo(0, size);
      ctx.bezierCurveTo(-size * 2, -size * 0.33, -size * 0.66, -size * 1.53, 0, -size * 0.43);
      ctx.bezierCurveTo(size * 0.66, -size * 1.53, size * 2, -size * 0.33, 0, size);
      const shine = ctx.createLinearGradient(-size, -size, size, size);
      shine.addColorStop(0, '#ffd1e5');
      shine.addColorStop(0.78, HEART_COLORS[index % HEART_COLORS.length]);
      ctx.fillStyle = shine;
    } else {
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(size * 0.16, -size * 0.16, size * 0.8, 0);
      ctx.quadraticCurveTo(size * 0.16, size * 0.16, 0, size);
      ctx.quadraticCurveTo(-size * 0.16, size * 0.16, -size * 0.8, 0);
      ctx.quadraticCurveTo(-size * 0.16, -size * 0.16, 0, -size);
      ctx.shadowColor = '#f9bd56';
      ctx.shadowBlur = 5;
      ctx.fillStyle = index % 3 ? '#fff5d4' : '#ffd67d';
    }
    ctx.fill();
    ctx.restore();
  }
}

function drawGem(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, shadow: string, highlight: string) {
  const surface = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.4, 0, x, y, radius);
  surface.addColorStop(0, highlight);
  surface.addColorStop(1, shadow);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = surface;
  ctx.fill();
}

// ============================================================================
// 10 NEW 2.5D ACCESSORIES
// ============================================================================

/** 1. Floppy Bunny Ears (left upright, right floppy with spring sway) */
function drawBunnyEar(
  ctx: CanvasRenderingContext2D,
  side: -1 | 1,
  floppy: boolean,
  timeMs: number,
  tilt: number,
) {
  const springSway = timeMs > 0
    ? Math.sin(timeMs / 240 + (floppy ? 0.6 : 0)) * (floppy ? 0.11 : 0.04) - tilt * (floppy ? 0.45 : 0.18)
    : 0;
  ctx.save();
  ctx.scale(side, 1);
  ctx.rotate(springSway);

  if (!floppy) {
    // Upright plush ear
    ctx.beginPath();
    ctx.moveTo(-12, 4);
    ctx.bezierCurveTo(-18, -32, -13, -72, 2, -78);
    ctx.bezierCurveTo(17, -72, 20, -28, 12, 5);
    ctx.closePath();
    ctx.fillStyle = '#fffaf6';
    ctx.fill();
    ctx.strokeStyle = '#d7c3c6';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-5, -2);
    ctx.bezierCurveTo(-9, -26, -6, -56, 2, -62);
    ctx.bezierCurveTo(10, -56, 11, -24, 5, -1);
    ctx.closePath();
    ctx.fillStyle = '#f6b3c9';
    ctx.fill();
  } else {
    // Base stem rising up then folding outward with secondary spring bounce
    const tipBounce = timeMs > 0 ? Math.sin(timeMs / 240 - 0.5) * 4.5 : 0;
    ctx.beginPath();
    ctx.moveTo(-11, 5);
    ctx.bezierCurveTo(-15, -26, -7, -50, 8, -50);
    ctx.bezierCurveTo(18, -50, 21, -34, 12, -16);
    ctx.lineTo(10, 5);
    ctx.closePath();
    ctx.fillStyle = '#fffaf6';
    ctx.fill();
    ctx.strokeStyle = '#d7c3c6';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Folded floppy tip hanging outward
    ctx.beginPath();
    ctx.moveTo(4, -49);
    ctx.bezierCurveTo(24, -52, 42, -32 + tipBounce, 37, -6 + tipBounce);
    ctx.bezierCurveTo(32, 6 + tipBounce, 18, 2 + tipBounce, 13, -14);
    ctx.bezierCurveTo(11, -26, 8, -38, 4, -49);
    ctx.closePath();
    ctx.fillStyle = '#fffaf6';
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(12, -40);
    ctx.bezierCurveTo(24, -38, 32, -24 + tipBounce, 29, -8 + tipBounce);
    ctx.bezierCurveTo(24, -4 + tipBounce, 18, -14, 12, -40);
    ctx.closePath();
    ctx.fillStyle = '#f6b3c9';
    ctx.fill();
  }
  ctx.restore();
}

/** 2. Heart Tint Glasses (Crisp Berry #C93B6B frame + translucent lenses + shine) */
function drawHeartGlasses(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'heart-glasses', 260, 140, 130, 70, (s) => {
    s.scale(2, 2);
    // Bridge & temples
    s.strokeStyle = '#C93B6B';
    s.lineWidth = 3.8;
    s.beginPath();
    s.moveTo(-8, -3);
    s.quadraticCurveTo(0, -8, 8, -3);
    s.moveTo(-47, -7); s.lineTo(-56, -11);
    s.moveTo(47, -7); s.lineTo(56, -11);
    s.stroke();

    for (const cx of [-26, 26]) {
      s.save();
      s.translate(cx, 0);
      s.beginPath();
      s.moveTo(0, 18);
      s.bezierCurveTo(-24, 4, -26, -16, -11, -18);
      s.bezierCurveTo(-3, -19, 0, -11, 0, -9);
      s.bezierCurveTo(0, -11, 3, -19, 11, -18);
      s.bezierCurveTo(26, -16, 24, 4, 0, 18);
      s.closePath();

      s.save();
      s.globalAlpha = 0.52;
      const grad = s.createLinearGradient(-16, -18, 16, 18);
      grad.addColorStop(0, '#ff8cb4');
      grad.addColorStop(1, '#c93b6b');
      s.fillStyle = grad;
      s.fill();
      s.restore();

      s.strokeStyle = '#9e2651';
      s.lineWidth = 5;
      s.stroke();
      s.strokeStyle = '#C93B6B';
      s.lineWidth = 3;
      s.stroke();

      // Diagonal white specular gloss
      s.beginPath();
      s.moveTo(-12, -9);
      s.lineTo(-4, -1);
      s.moveTo(-14, -2);
      s.lineTo(-9, 3);
      s.strokeStyle = 'rgba(255,255,255,0.85)';
      s.lineWidth = 2.4;
      s.stroke();
      s.restore();
    }
  });
}

/** 3. Pixel 8-Bit Shades (crisp blocky #18181B shades + white pixel shine) */
function drawPixelShades(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'pixel-shades', 260, 110, 130, 55, (s) => {
    s.scale(2, 2);
    const p = 4.5;
    const rect = (gx: number, gy: number, gw: number, gh: number, color: string) => {
      s.fillStyle = color;
      s.fillRect(Math.round(gx * p), Math.round(gy * p), Math.round(gw * p), Math.round(gh * p));
    };
    // Top bar across full width
    rect(-12, -3, 24, 1, '#18181B');
    // Left lens block
    rect(-11, -2, 9, 3, '#18181B');
    rect(-10, 1, 7, 1, '#18181B');
    rect(-9, 2, 5, 1, '#18181B');
    // Right lens block
    rect(2, -2, 9, 3, '#18181B');
    rect(3, 1, 7, 1, '#18181B');
    rect(4, 2, 5, 1, '#18181B');
    // Crisp 8-bit white specular pixels
    rect(-9, -2, 1, 1, '#FFFFFF');
    rect(-8, -1, 1, 1, '#FFFFFF');
    rect(-7, 0, 1, 1, '#FFFFFF');
    rect(-5, -2, 1, 1, '#FFFFFF');
    rect(-4, -1, 1, 1, '#FFFFFF');

    rect(4, -2, 1, 1, '#FFFFFF');
    rect(5, -1, 1, 1, '#FFFFFF');
    rect(6, 0, 1, 1, '#FFFFFF');
    rect(8, -2, 1, 1, '#FFFFFF');
    rect(9, -1, 1, 1, '#FFFFFF');
  }, true);
}

/** 4. Soft Blush & Freckles */
function drawCheekBlush(ctx: CanvasRenderingContext2D, side: -1 | 1) {
  ctx.save();
  ctx.scale(side, 1);
  // Soft-light pink radial glow
  ctx.save();
  const prevComp = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'soft-light';
  const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
  grad.addColorStop(0, 'rgba(244, 114, 162, 0.85)');
  grad.addColorStop(0.55, 'rgba(244, 114, 162, 0.42)');
  grad.addColorStop(1, 'rgba(244, 114, 162, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 23, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = prevComp;
  ctx.restore();

  // Gentle visible pink blush tint (ensures readability on all skin tones & browsers)
  const softGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, 20);
  softGrad.addColorStop(0, 'rgba(236, 112, 156, 0.34)');
  softGrad.addColorStop(0.65, 'rgba(236, 112, 156, 0.14)');
  softGrad.addColorStop(1, 'rgba(236, 112, 156, 0)');
  ctx.fillStyle = softGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 21, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // 5 warm freckles
  ctx.fillStyle = 'rgba(138, 76, 60, 0.58)';
  const dots: readonly [number, number, number][] = [
    [-9, -3, 1.35],
    [-3, 2, 1.5],
    [4, -4, 1.25],
    [9, 1, 1.4],
    [1, 5, 1.15],
  ];
  for (const [x, y, r] of dots) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 5. Daisy Flower Crown (7 curved white-gold daisies + sage leaves) */
function drawDaisyCrown(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'daisy-crown', 320, 140, 160, 95, (s) => {
    s.scale(2, 2);
    // Subtle sage vine band
    s.strokeStyle = '#6c9068';
    s.lineWidth = 3.2;
    s.beginPath();
    s.moveTo(-64, 12);
    s.quadraticCurveTo(0, -18, 64, 12);
    s.stroke();

    // Small sage leaves peeking out
    for (const [lx, ly, rot] of [[-46, 0, -0.6], [-18, -9, -0.25], [18, -9, 0.25], [46, 0, 0.6]] as const) {
      s.save();
      s.translate(lx, ly);
      s.rotate(rot);
      s.fillStyle = '#7ea67b';
      s.beginPath();
      s.ellipse(0, -6, 9, 4, 0, 0, Math.PI * 2);
      s.fill();
      s.restore();
    }

    // 7 daisies arranged along the arch
    const flowers: readonly [number, number, number][] = [
      [-56, 8, 9.5],
      [-37, -1, 11],
      [-19, -8, 12.2],
      [0, -11, 13.5],
      [19, -8, 12.2],
      [37, -1, 11],
      [56, 8, 9.5],
    ];
    for (const [fx, fy, r] of flowers) {
      s.save();
      s.translate(fx, fy);
      // 8 white petals
      for (let p = 0; p < 8; p++) {
        const a = (p * Math.PI) / 4;
        s.save();
        s.rotate(a);
        s.fillStyle = '#FFFFFF';
        s.strokeStyle = '#e4dcd6';
        s.lineWidth = 0.8;
        s.beginPath();
        s.ellipse(0, -r * 0.62, r * 0.27, r * 0.5, 0, 0, Math.PI * 2);
        s.fill();
        s.stroke();
        s.restore();
      }
      // Warm yellow-gold center
      s.beginPath();
      s.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      s.fillStyle = '#f6c94c';
      s.fill();
      s.strokeStyle = '#d49a24';
      s.lineWidth = 1;
      s.stroke();
      s.restore();
    }
  });
}

/** 6. Plush Bear Ears (headband + round soft mocha/cream ears) */
function drawBearHeadband(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'bear-band', 280, 130, 140, 85, (s) => {
    s.scale(2, 2);
    s.strokeStyle = '#8b5e3c';
    s.lineWidth = 7.5;
    s.beginPath();
    s.moveTo(-54, 16);
    s.quadraticCurveTo(0, -18, 54, 16);
    s.stroke();
    s.strokeStyle = '#b58463';
    s.lineWidth = 4;
    s.beginPath();
    s.moveTo(-52, 15);
    s.quadraticCurveTo(0, -17, 52, 15);
    s.stroke();
  });
}

function drawBearEar(ctx: CanvasRenderingContext2D, side: -1 | 1) {
  ctx.scale(side, 1);
  drawCachedSprite(ctx, 'bear-ear', 120, 120, 60, 75, (s) => {
    s.scale(2, 2);
    const outer = s.createRadialGradient(-4, -18, 3, 2, -12, 24);
    outer.addColorStop(0, '#c89774');
    outer.addColorStop(1, '#8c5d3c');
    s.beginPath();
    s.arc(4, -14, 21, 0, Math.PI * 2);
    s.fillStyle = outer;
    s.fill();
    s.strokeStyle = '#664026';
    s.lineWidth = 2;
    s.stroke();

    s.beginPath();
    s.arc(4, -13, 12, 0, Math.PI * 2);
    s.fillStyle = '#f4d9be';
    s.fill();
  });
}

/** 7. Kawaii Band-Aid across nose bridge */
function drawKawaiiBandaid(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'kawaii-bandaid', 180, 80, 90, 40, (s) => {
    s.scale(2, 2);
    // Main pastel strip
    s.beginPath();
    s.roundRect(-34, -10, 68, 20, 10);
    s.fillStyle = '#fbe1e8';
    s.fill();
    s.strokeStyle = '#d48aa1';
    s.lineWidth = 1.8;
    s.stroke();

    // Inner absorbent pad
    s.beginPath();
    s.roundRect(-14, -8, 28, 16, 4);
    s.fillStyle = '#fff7f9';
    s.fill();
    s.strokeStyle = '#ebb4c5';
    s.lineWidth = 1;
    s.stroke();

    // Breathable perforation dots
    s.fillStyle = '#d48aa1';
    for (const x of [-25, -20, 20, 25]) {
      for (const y of [-4, 0, 4]) {
        s.beginPath();
        s.arc(x, y, 1.05, 0, Math.PI * 2);
        s.fill();
      }
    }

    // Cute mini berry heart at center
    s.fillStyle = '#C93B6B';
    s.beginPath();
    s.moveTo(0, 4.5);
    s.bezierCurveTo(-7, -0.5, -3.5, -5.5, 0, -2);
    s.bezierCurveTo(3.5, -5.5, 7, -0.5, 0, 4.5);
    s.fill();
  });
}

/** 8. Y2K Headphones (silver-berry curved band + 2.5D earcups) */
function drawY2kHeadband(ctx: CanvasRenderingContext2D) {
  drawCachedSprite(ctx, 'y2k-band', 320, 200, 160, 145, (s) => {
    s.scale(2, 2);
    // Outer metallic arch
    const metal = s.createLinearGradient(-64, -56, 64, 10);
    metal.addColorStop(0, '#a8b0be');
    metal.addColorStop(0.35, '#f2f4f8');
    metal.addColorStop(0.65, '#c2c9d6');
    metal.addColorStop(1, '#848c9c');
    s.strokeStyle = '#2e2b36';
    s.lineWidth = 14;
    s.beginPath();
    s.moveTo(-62, 18);
    s.bezierCurveTo(-66, -42, -34, -56, 0, -56);
    s.bezierCurveTo(34, -56, 66, -42, 62, 18);
    s.stroke();

    s.strokeStyle = metal;
    s.lineWidth = 10;
    s.stroke();

    // Crisp Berry inner cushion pad at crown
    s.strokeStyle = '#C93B6B';
    s.lineWidth = 5;
    s.beginPath();
    s.moveTo(-28, -48);
    s.quadraticCurveTo(0, -56, 28, -48);
    s.stroke();
  });
}

function drawY2kEarcup(ctx: CanvasRenderingContext2D, side: -1 | 1) {
  ctx.scale(side, 1);
  drawCachedSprite(ctx, 'y2k-earcup', 96, 140, 48, 70, (s) => {
    s.scale(2, 2);
    // Soft inner foam cushion
    s.beginPath();
    s.roundRect(-12, -24, 14, 48, 7);
    s.fillStyle = '#25232c';
    s.fill();

    // Glossy metallic Y2K shell
    const shell = s.createLinearGradient(-4, -22, 14, 22);
    shell.addColorStop(0, '#f5f7fb');
    shell.addColorStop(0.5, '#bcc4d4');
    shell.addColorStop(1, '#7a8396');
    s.beginPath();
    s.roundRect(-2, -22, 16, 44, 8);
    s.fillStyle = shell;
    s.fill();
    s.strokeStyle = '#2e2b36';
    s.lineWidth = 2;
    s.stroke();

    // Berry LED accent bar
    s.beginPath();
    s.roundRect(4, -12, 5, 24, 2.5);
    s.fillStyle = '#C93B6B';
    s.fill();
    // Specular pill highlight
    s.fillStyle = 'rgba(255,255,255,0.85)';
    s.fillRect(1, -16, 2.2, 14);
  });
}

/** 9. Glowing Angel Halo (floating golden-cream ellipse + lighter glow + sparkles) */
function drawAngelHalo(ctx: CanvasRenderingContext2D, timeMs: number) {
  const floatY = timeMs > 0 ? Math.sin(timeMs / 420) * 4.5 : 0;
  ctx.save();
  ctx.translate(0, -44 + floatY);

  // Soft additive glow layer
  ctx.save();
  const prevComp = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = 'rgba(255, 226, 130, 0.55)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.ellipse(0, 0, 46, 12, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalCompositeOperation = prevComp;
  ctx.restore();

  // Golden-cream ring body
  const ringGrad = ctx.createLinearGradient(-46, -12, 46, 12);
  ringGrad.addColorStop(0, '#ffe899');
  ringGrad.addColorStop(0.5, '#fffaf0');
  ringGrad.addColorStop(1, '#f5c34d');
  ctx.strokeStyle = '#d99e26';
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, 46, 12, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = 4.6;
  ctx.stroke();

  // 3 tiny twinkling stars around the halo
  const stars: readonly [number, number, number][] = [
    [-54, -4, 0],
    [52, -6, 2.1],
    [14, -18, 4.2],
  ];
  for (const [sx, sy, offset] of stars) {
    const pulse = timeMs > 0 ? 0.55 + 0.45 * Math.sin(timeMs / 280 + offset) : 0.85;
    const sz = 5.5 * pulse;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.fillStyle = '#fff9d6';
    ctx.beginPath();
    ctx.moveTo(0, -sz);
    ctx.quadraticCurveTo(0, 0, sz, 0);
    ctx.quadraticCurveTo(0, 0, 0, sz);
    ctx.quadraticCurveTo(0, 0, -sz, 0);
    ctx.quadraticCurveTo(0, 0, 0, -sz);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** 10. Mini Devil Horns (glossy crimson/berry curved horns with specular shine) */
function drawDevilHorn(ctx: CanvasRenderingContext2D, side: -1 | 1) {
  ctx.scale(side, 1);
  drawCachedSprite(ctx, 'devil-horn', 120, 130, 60, 100, (s) => {
    s.scale(2, 2);
    const hornGrad = s.createLinearGradient(-10, 4, 16, -42);
    hornGrad.addColorStop(0, '#7c1238');
    hornGrad.addColorStop(0.55, '#C93B6B');
    hornGrad.addColorStop(1, '#f45d8b');
    s.beginPath();
    s.moveTo(-13, 4);
    s.bezierCurveTo(-12, -16, -2, -34, 14, -44);
    s.bezierCurveTo(15, -24, 16, -8, 12, 6);
    s.quadraticCurveTo(0, 10, -13, 4);
    s.closePath();
    s.fillStyle = hornGrad;
    s.fill();
    s.strokeStyle = '#570a25';
    s.lineWidth = 2;
    s.stroke();

    // Crisp glossy highlight streak
    s.beginPath();
    s.moveTo(-4, -4);
    s.quadraticCurveTo(1, -20, 9, -33);
    s.strokeStyle = 'rgba(255,255,255,0.75)';
    s.lineWidth = 2.2;
    s.stroke();
  });
}
