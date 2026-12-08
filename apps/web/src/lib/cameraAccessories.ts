import type { BoothMode, CameraAccessoryId } from '@momentos/shared';

export interface Point { x: number; y: number }
export interface FaceAnchors {
  eyes: readonly [Point, Point];
  temples: readonly [Point, Point];
  upperTemples: readonly [Point, Point];
  forehead: Point;
  nose: Point;
}

export interface CameraBox { x: number; y: number; width: number; height: number }

export function flipbookCameraBoxes(width: number, height: number, mode: BoothMode, localOnRight: boolean) {
  if (mode === 'solo') return { local: { x: 0, y: 0, width, height }, remote: null };
  const half = width / 2;
  const left = { x: 0, y: 0, width: half, height };
  const right = { ...left, x: half };
  return localOnRight ? { local: right, remote: left } : { local: left, remote: right };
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

export function faceAnchorsFromLandmarks(points: readonly Point[]): FaceAnchors | null {
  const landmarks = [33, 133, 362, 263, 234, 454, 103, 332, 10, 1].map((index) => points[index]);
  if (!landmarks.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
  const [outerLeft, innerLeft, innerRight, outerRight, leftTemple, rightTemple, upperLeft, upperRight, forehead, nose] = landmarks;

  return {
    eyes: [midpoint(outerLeft, innerLeft), midpoint(innerRight, outerRight)],
    temples: [leftTemple, rightTemple],
    upperTemples: [upperLeft, upperRight],
    forehead,
    nose,
  };
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function drawCameraAccessory(
  ctx: CanvasRenderingContext2D, id: CameraAccessoryId, face: FaceAnchors, timeMs: number,
) {
  if (id === 'none') return;
  const [leftEye, rightEye] = face.eyes;
  const eyeDistance = distance(leftEye, rightEye);
  const faceWidth = distance(...face.temples);
  if (eyeDistance < 3 || faceWidth < 5) return;
  const tilt = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const eyeCenter = midpoint(leftEye, rightEye);
  if (id === 'cat-ears') {
    // Each ear has its own anchor, so it follows the nearer/farther side during a turn.
    drawAtAnchor(ctx, face.upperTemples[0], tilt, faceWidth / 110, () => drawCatEar(ctx, -1));
    drawAtAnchor(ctx, face.upperTemples[1], tilt, faceWidth / 110, () => drawCatEar(ctx, 1));
    return;
  }
  const glasses = id === 'star-glasses' || id === 'clear-glasses' || id === 'oval-sunglasses';
  const anchor = glasses ? eyeCenter : id === 'clown-nose' ? face.nose
    : id === 'hair-bow' ? face.upperTemples[1] : face.forehead;

  drawAtAnchor(ctx, anchor, tilt, glasses ? eyeDistance / 54 : faceWidth / 110, () => {
    switch (id) {
      case 'santa-hat': drawSantaHat(ctx, timeMs); break;
      case 'star-glasses': drawStarGlasses(ctx); break;
      case 'clown-nose': drawClownNose(ctx); break;
      case 'clear-glasses': drawGlasses(ctx, false); break;
      case 'oval-sunglasses': drawGlasses(ctx, true); break;
      case 'knit-beanie': drawBeanie(ctx); break;
      case 'hair-bow': drawHairBow(ctx); break;
      case 'floating-love': drawAboveHead(ctx, timeMs, true); break;
      case 'star-sparkle': drawAboveHead(ctx, timeMs, false); break;
    }
  });
}

function drawAtAnchor(ctx: CanvasRenderingContext2D, anchor: Point, tilt: number, scale: number, draw: () => void) {
  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw();
  ctx.restore();
}

export function drawTrackedCameraAccessory(
  ctx: CanvasRenderingContext2D, id: CameraAccessoryId, face: FaceAnchors | null,
  sourceWidth: number, sourceHeight: number, box: CameraBox, mirror: boolean, timeMs: number,
) {
  if (id === 'none' || !face || !sourceWidth || !sourceHeight) return;
  const crop = cameraCoverCrop(sourceWidth, sourceHeight, box);
  const project = (point: Point): Point => ({
    x: (point.x * sourceWidth - crop.x) / crop.width * box.width,
    y: (point.y * sourceHeight - crop.y) / crop.height * box.height,
  });
  const nose = project(face.nose);
  if (nose.x < 0 || nose.x > box.width || nose.y < 0 || nose.y > box.height) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.translate(box.x + (mirror ? box.width : 0), box.y);
  if (mirror) ctx.scale(-1, 1);
  drawCameraAccessory(ctx, id, {
    eyes: [project(face.eyes[0]), project(face.eyes[1])],
    temples: [project(face.temples[0]), project(face.temples[1])],
    upperTemples: [project(face.upperTemples[0]), project(face.upperTemples[1])],
    forehead: project(face.forehead),
    nose,
  }, timeMs);
  ctx.restore();
}

function drawSantaHat(ctx: CanvasRenderingContext2D, timeMs: number) {
  const sway = Math.sin(timeMs / 230) * 3;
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
  ctx.beginPath();
  ctx.moveTo(-19, 0);
  ctx.quadraticCurveTo(-2, -42, 17, -47);
  ctx.quadraticCurveTo(27, -32, 20, 10);
  ctx.closePath();
  ctx.fillStyle = '#392937';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-5, -2);
  ctx.quadraticCurveTo(4, -26, 14, -33);
  ctx.quadraticCurveTo(19, -21, 15, 1);
  ctx.closePath();
  ctx.fillStyle = '#f2a4be';
  ctx.fill();
}

function drawStarGlasses(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-13, 0);
  ctx.quadraticCurveTo(0, -6, 13, 0);
  ctx.strokeStyle = '#3e2850';
  ctx.lineWidth = 4;
  ctx.stroke();
  for (const center of [-27, 27]) {
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const radius = i % 2 === 0 ? 24 : 13.5;
      const x = center + Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#3e2850';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#f9d27337';
    ctx.fill();
    ctx.strokeStyle = '#ffd36c';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

function drawClownNose(ctx: CanvasRenderingContext2D) {
  const gradient = ctx.createRadialGradient(-5, -7, 1, 1, 1, 16);
  gradient.addColorStop(0, '#ff9a9f');
  gradient.addColorStop(0.52, '#e83855');
  gradient.addColorStop(1, '#a31538');
  ctx.beginPath();
  ctx.ellipse(0, 0, 13, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();
}

function drawGlasses(ctx: CanvasRenderingContext2D, dark: boolean) {
  ctx.strokeStyle = dark ? '#2a2021' : '#f4e3df';
  ctx.lineWidth = dark ? 4 : 4.8;
  ctx.beginPath();
  ctx.moveTo(-10, -1);
  ctx.quadraticCurveTo(0, -8, 10, -1);
  ctx.moveTo(-44, -2); ctx.lineTo(-54, -7);
  ctx.moveTo(44, -2); ctx.lineTo(54, -7);
  ctx.stroke();
  for (const x of [-27, 27]) {
    ctx.beginPath();
    if (dark) ctx.ellipse(x, 0, 20, 12, 0, 0, Math.PI * 2);
    else ctx.roundRect(x - 19, -13, 38, 26, 7);
    const lens = ctx.createLinearGradient(x, -13, x + 8, 13);
    lens.addColorStop(0, dark ? '#4c393b' : '#fff4f035');
    lens.addColorStop(1, dark ? '#201c24' : '#e9cbd11c');
    ctx.fillStyle = lens;
    ctx.fill();
    if (!dark) {
      ctx.strokeStyle = '#8f7377';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = '#f4e3df';
      ctx.lineWidth = 3.2;
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 11, -6);
    ctx.quadraticCurveTo(x - 6, -9, x - 1, -8);
    ctx.strokeStyle = dark ? '#e5d0cf75' : '#ffffffd0';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = '#2a2021';
    ctx.lineWidth = 4;
  }
}

function drawBeanie(ctx: CanvasRenderingContext2D) {
  const cloth = ctx.createLinearGradient(-48, -55, 50, 18);
  cloth.addColorStop(0, '#38536e');
  cloth.addColorStop(1, '#1a2a42');
  ctx.beginPath();
  ctx.moveTo(-57, 6);
  ctx.bezierCurveTo(-57, -36, -39, -68, -5, -68);
  ctx.bezierCurveTo(37, -67, 56, -32, 59, 6);
  ctx.closePath();
  ctx.fillStyle = cloth;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#172437';
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(-59, -6, 120, 21, 8);
  ctx.fillStyle = '#304963';
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 1;
  for (let x = -51; x <= 53; x += 5) {
    ctx.beginPath();
    ctx.moveTo(x, -3);
    ctx.lineTo(x + 1, 12);
    ctx.stroke();
  }
}

function drawHairBow(ctx: CanvasRenderingContext2D) {
  ctx.rotate(.26);
  ctx.translate(4, -15);
  ctx.fillStyle = '#de789f';
  ctx.strokeStyle = '#9b4267';
  ctx.lineWidth = 1.8;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(side * 23, -26, side * 29, -12, side * 21, 12);
    ctx.quadraticCurveTo(side * 14, 16, 0, 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(side * 20, 22);
    ctx.lineTo(side * 9, 20);
    ctx.lineTo(side * 7, 25);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  drawGem(ctx, 0, 1, 5, '#ad4d77', '#f5a8c8');
}

const ABOVE_HEAD_LANES = [-51, -29, -10, 15, 35, 55, 0, -42, 46];
const HEART_COLORS = ['#ed5994', '#f783ae', '#f36285', '#d954a5'];

function drawAboveHead(ctx: CanvasRenderingContext2D, timeMs: number, hearts: boolean) {
  const count = hearts ? 7 : ABOVE_HEAD_LANES.length;
  for (let index = 0; index < count; index++) {
    const duration = (hearts ? 1980 : 1320) + (index % 3) * 110;
    const phase = (timeMs / duration + index / count) % 1;
    const rise = hearts ? 31 : 11;
    const bob = Math.sin(phase * Math.PI * 2 + index);
    const baseSize = index < 6 ? 7 + (index % 3) * 2 : 4.5;
    const size = baseSize * (.53 + .47 * Math.sin(phase * Math.PI));

    ctx.save();
    ctx.globalAlpha *= Math.min(1, phase * 7, (1 - phase) * 5);
    ctx.translate(ABOVE_HEAD_LANES[index] + bob * 6, -24 - (index % 3) * 9 - phase * rise);
    ctx.rotate(hearts ? bob * .32 : index * .25 + phase * .7);
    ctx.beginPath();
    if (hearts) {
      ctx.moveTo(0, size);
      ctx.bezierCurveTo(-size * 2, -size * .33, -size * .66, -size * 1.53, 0, -size * .43);
      ctx.bezierCurveTo(size * .66, -size * 1.53, size * 2, -size * .33, 0, size);
      const shine = ctx.createLinearGradient(-size, -size, size, size);
      shine.addColorStop(0, '#ffd1e5');
      shine.addColorStop(.78, HEART_COLORS[index % HEART_COLORS.length]);
      ctx.fillStyle = shine;
    } else {
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(size * .16, -size * .16, size * .8, 0);
      ctx.quadraticCurveTo(size * .16, size * .16, 0, size);
      ctx.quadraticCurveTo(-size * .16, size * .16, -size * .8, 0);
      ctx.quadraticCurveTo(-size * .16, -size * .16, 0, -size);
      ctx.shadowColor = '#f9bd56';
      ctx.shadowBlur = 5;
      ctx.fillStyle = index % 3 ? '#fff5d4' : '#ffd67d';
    }
    ctx.fill();
    ctx.restore();
  }
}

function drawGem(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, shadow: string, highlight: string) {
  const surface = ctx.createRadialGradient(x - radius * .3, y - radius * .4, 0, x, y, radius);
  surface.addColorStop(0, highlight);
  surface.addColorStop(1, shadow);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = surface;
  ctx.fill();
}
