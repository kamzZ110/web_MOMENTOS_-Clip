import type { Point } from '../../lib/cameraAccessories';
import { getTrackingProfile, prefersReducedMotion } from '../../lib/trackingFilters';
import type { EffectDemo, EffectDemoId } from './effectDemos';

export const DEMO_WIDTH = 640;
export const DEMO_HEIGHT = 360;
export const DEMO_ANIMATION_MS = 1800;

const INK = '#18181b';
const BERRY = '#c93b6b';
const SKY = '#7ab3ef';
const GOLD = '#ffd978';
const TAU = Math.PI * 2;

// Spring / Easing primitives
function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp01(t) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function softFadeTail(progress: number, startFade = 0.76): number {
  if (progress <= startFade) return 1;
  const u = clamp01((progress - startFade) / (1 - startFade));
  return 1 - u * u;
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
  ctx.fill();
}

function polygon(ctx: CanvasRenderingContext2D, points: readonly (readonly [number, number])[], color: string) {
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, rays = 4, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.beginPath();
  for (let index = 0; index < rays * 2; index += 1) {
    const angle = (index * Math.PI) / rays - Math.PI / 2;
    const radius = index % 2 ? size * 0.36 : size;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(size, size);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0.65);
  ctx.bezierCurveTo(-1.5, -0.3, -0.45, -1.05, 0, -0.42);
  ctx.bezierCurveTo(0.45, -1.05, 1.5, -0.3, 0, 0.65);
  ctx.fill();
  ctx.restore();
}

function flowerShape(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, rot: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  for (let petal = 0; petal < 5; petal++) {
    const angle = (petal * TAU) / 5;
    ellipse(ctx, Math.cos(angle) * size * 0.82, Math.sin(angle) * size * 0.82, size * 0.62, size * 0.62, color);
  }
  ellipse(ctx, 0, 0, size * 0.44, size * 0.44, '#ffe7a7');
  ctx.restore();
}

/**
 * Deterministic physics particle burst with adaptive mobile particle budget,
 * initial velocity, gravity/buoyancy, air drag, spin, and additive glow option.
 */
function physicsParticleBurst(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  progress: number,
  colors: readonly string[],
  kind: 'star' | 'heart' | 'flower' | 'spark',
  options?: {
    baseCount?: number;
    speed?: number;
    gravity?: number;
    additive?: boolean;
    reducedMotion?: boolean;
  },
) {
  const t = clamp01(progress);
  if (t <= 0 || t >= 1) return;
  const particleScale = getTrackingProfile().particleScale;
  const baseCount = options?.baseCount ?? 18;
  const count = Math.max(6, Math.round(baseCount * (options?.reducedMotion ? 0.5 : particleScale)));
  const speedBase = options?.speed ?? 135;
  const gravity = options?.gravity ?? 95;
  const alpha = softFadeTail(t, 0.58) * Math.min(1, t * 7);

  ctx.save();
  if (options?.additive) ctx.globalCompositeOperation = 'lighter';
  const drag = 1 - Math.exp(-2.8 * t);

  for (let i = 0; i < count; i++) {
    // Golden-angle spread + deterministic variation per particle index
    const seedA = ((i * 0.6180339) % 1);
    const seedB = ((i * 0.381966 + 0.19) % 1);
    const angle = i * 2.399963 + (seedB - 0.5) * 0.45;
    const speed = speedBase * (0.55 + seedA * 0.85);
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed - (gravity > 0 ? 38 : 0);

    const motionT = options?.reducedMotion ? 0.35 : t;
    const px = originX + vx * drag * 0.88;
    const py = originY + vy * drag * 0.88 + 0.5 * gravity * motionT * motionT;
    const spin = (i % 2 === 0 ? 1 : -1) * (1.2 + seedB * 3.5) * motionT;
    const popScale = easeOutBack(Math.min(1, t * 4.5));
    const size = (5.5 + seedA * 6.5) * popScale * (1 - t * 0.32);
    const color = colors[i % colors.length];

    ctx.globalAlpha = alpha * (0.68 + seedB * 0.32);
    if (kind === 'heart') heart(ctx, px, py, size * 0.95, color, spin * 0.35);
    else if (kind === 'flower') flowerShape(ctx, px, py, size * 0.88, color, spin);
    else if (kind === 'spark') star(ctx, px, py, size * 1.15, color, 4, spin);
    else star(ctx, px, py, size, color, i % 3 === 0 ? 5 : 4, spin);
  }
  ctx.restore();
}

/**
 * Smooth quadratic-Bezier tapered ribbon trail following filtered hand history.
 */
function drawSmoothRibbonTrail(
  ctx: CanvasRenderingContext2D,
  trail: readonly Point[],
  colorA: string,
  colorB: string,
  alpha: number,
  maxWidth = 18,
) {
  if (trail.length < 2 || alpha <= 0.01) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';

  for (let pass = 0; pass < 2; pass++) {
    const isGlow = pass === 0;
    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1];
      const p1 = trail[i];
      const prev = trail[Math.max(0, i - 2)];
      const mx0 = (prev.x + p0.x) * 0.5 * DEMO_WIDTH;
      const my0 = (prev.y + p0.y) * 0.5 * DEMO_HEIGHT;
      const mx1 = (p0.x + p1.x) * 0.5 * DEMO_WIDTH;
      const my1 = (p0.y + p1.y) * 0.5 * DEMO_HEIGHT;
      const cpx = p0.x * DEMO_WIDTH;
      const cpy = p0.y * DEMO_HEIGHT;

      const ratio = i / (trail.length - 1);
      ctx.beginPath();
      ctx.moveTo(mx0, my0);
      ctx.quadraticCurveTo(cpx, cpy, mx1, my1);
      ctx.strokeStyle = i % 2 === 0 ? colorA : colorB;
      ctx.globalAlpha = alpha * ratio * (isGlow ? 0.38 : 0.88);
      ctx.lineWidth = Math.max(2, ratio * maxWidth * (isGlow ? 1.85 : 0.72));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = INK) {
  ctx.fillStyle = color;
  ctx.font = `800 ${size}px Outfit, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function drawHand(ctx: CanvasRenderingContext2D, x: number, y: number, effect: EffectDemoId, skin: string, direction: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(direction, 1);
  ctx.strokeStyle = skin;
  ctx.lineCap = 'round';
  ctx.lineWidth = 10;
  ctx.beginPath();
  if (effect === 'power-up-duo') {
    ctx.moveTo(0, 4); ctx.lineTo(4, -18);
  } else {
    for (let index = 0; index < 4; index += 1) {
      ctx.moveTo((index - 1.5) * 6, 4);
      ctx.lineTo((index - 1.5) * 9, -15 - (index % 3) * 3);
    }
  }
  ctx.stroke();
  ellipse(ctx, 0, 5, 14, 14, skin);
  ctx.restore();
}

function drawPerson(ctx: CanvasRenderingContext2D, x: number, isRight: boolean, active: boolean, id: EffectDemoId, time: number) {
  const skin = isRight ? '#ad694d' : '#e2a373';
  const direction = isRight ? -1 : 1;
  ctx.save();
  ctx.translate(x, 187);
  if (id === 'nope-shake' && active) ctx.rotate(Math.sin(time * TAU * 2) * 0.16);
  ellipse(ctx, 0, 130, 84, 66, isRight ? '#617a9d' : '#7a5169');
  if (isRight) ellipse(ctx, 37, -58, 26, 25, '#30202c');
  ellipse(ctx, 0, -13, 57, 65, isRight ? '#30202c' : '#342735');
  ellipse(ctx, 0, 7, 46, 50, skin);
  ellipse(ctx, -18, -36, 31, 14, isRight ? '#30202c' : '#342735');
  ellipse(ctx, 18, -2, 3.8, 5.5, INK);
  ellipse(ctx, -18, -2, 3.8, 5.5, INK);
  const mouthOpen = active && (id === 'comic-boom' || (id === 'kiss-relay' && !isRight));
  ellipse(ctx, 0, 23, mouthOpen ? 8 : 10, mouthOpen ? 10 : 3, '#532b40');
  if (active && ['magic-wipe', 'power-up-duo', 'color-trail-wave', 'kiss-relay'].includes(id)) {
    const xHand = direction * (id === 'kiss-relay' ? (isRight ? 85 : 37) : 72);
    const yHand = id === 'color-trail-wave' ? Math.sin(time * TAU * 2) * 34 : 25;
    if (id === 'kiss-relay' && !isRight) ellipse(ctx, xHand, yHand + 15, 15, 9, skin);
    else drawHand(ctx, xHand, yHand, id, skin, direction);
  }
  ctx.restore();
}

function drawAnimation(
  ctx: CanvasRenderingContext2D,
  effect: EffectDemo,
  progress: number,
  trail?: readonly Point[],
  reducedMotion = false,
) {
  const color = effect.color;
  const fade = softFadeTail(progress);

  ctx.save();
  ctx.globalAlpha *= fade;

  switch (effect.id) {
    case 'smile-bloom': {
      // Spring-blooming halo flowers + buoyant floating petals
      const pop = easeOutBack(Math.min(1, progress * 2.8));
      physicsParticleBurst(ctx, 320, 178, progress, [color, '#ffb7d5', '#ffe7a7', '#fff'], 'flower', {
        baseCount: 16, speed: 120, gravity: -45, reducedMotion,
      });
      physicsParticleBurst(ctx, 320, 178, progress, ['#fff6cc', '#ffd1e5', color], 'spark', {
        baseCount: 10, speed: 145, gravity: -20, additive: true, reducedMotion,
      });
      for (let flower = 0; flower < 6; flower++) {
        const localT = clamp01(progress * 2.4 - flower * 0.08);
        const bloom = easeOutBack(localT);
        const x = 320 + (flower % 2 ? 1 : -1) * (46 + flower * 10 + easeOutExpo(progress) * 24);
        const y = 204 - flower * 10 - easeOutExpo(progress) * 28;
        flowerShape(ctx, x, y, 7.5 * bloom * pop * 0.85, color, (reducedMotion ? 0 : progress * 1.4) + flower);
      }
      break;
    }

    case 'finger-heart': {
      const rise = easeOutExpo(progress);
      const y = 196 - rise * 72;
      if (progress < 0.56) {
        const pop = easeOutBack(progress / 0.32);
        const pulse = reducedMotion ? 1 : 1 + Math.sin(progress * 18) * 0.06;
        // Soft additive heart glow
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.45 * fade;
        heart(ctx, 320, y, (14 + rise * 26) * pop * 1.22, '#ff8cb4');
        ctx.restore();
        heart(ctx, 320, y, (13 + rise * 25) * pop * pulse, color);
      } else {
        const burstT = (progress - 0.56) / 0.44;
        physicsParticleBurst(ctx, 320, y, burstT, [color, '#ff9ec0', '#ffdde4', GOLD], 'heart', {
          baseCount: 20, speed: 140, gravity: 55, reducedMotion,
        });
        physicsParticleBurst(ctx, 320, y, burstT, ['#fff', GOLD, '#ffb4cf'], 'spark', {
          baseCount: 12, speed: 170, gravity: 20, additive: true, reducedMotion,
        });
      }
      break;
    }

    case 'high-five-link': {
      const approach = easeInOutCubic(Math.min(1, progress * 1.8));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const side of [-1, 1]) {
        const x = 320 + side * (1 - approach) * 112;
        const r = 14 + easeOutBack(Math.min(1, progress * 1.5)) * 28;
        ctx.beginPath();
        ctx.arc(x, 165, r, 0, TAU);
        ctx.lineWidth = 5;
        ctx.strokeStyle = side < 0 ? BERRY : SKY;
        ctx.stroke();
      }
      ctx.restore();
      if (progress > 0.54) {
        const impactT = (progress - 0.54) / 0.46;
        // Expanding shockwave ring
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = Math.max(1, 8 * (1 - impactT));
        ctx.globalAlpha = (1 - impactT) * 0.85;
        ctx.beginPath();
        ctx.arc(320, 165, 20 + easeOutExpo(impactT) * 120, 0, TAU);
        ctx.stroke();
        ctx.restore();

        physicsParticleBurst(ctx, 320, 165, impactT, [BERRY, SKY, GOLD, '#fff'], 'star', {
          baseCount: 24, speed: 175, gravity: 60, additive: true, reducedMotion,
        });
      }
      break;
    }

    case 'comic-boom':
    case 'nope-shake': {
      const pop = easeOutBack(Math.min(1, progress * 3.8));
      const wobble = reducedMotion ? 0
        : effect.id === 'nope-shake'
          ? Math.sin(progress * TAU * 3.5) * 13 * (1 - progress * 0.65)
          : Math.sin(progress * TAU * 2) * 3 * (1 - progress);
      const x = 320 + wobble;
      physicsParticleBurst(ctx, x, 101, progress, [color, '#fff4c6', BERRY, INK], 'star', {
        baseCount: 18, speed: 155, gravity: 85, reducedMotion,
      });
      ctx.save();
      ctx.translate(x, 101);
      ctx.scale(pop, pop);
      star(ctx, 0, 0, 94, INK, 12);
      star(ctx, 0, 0, 84, color, 12);
      ellipse(ctx, 0, 0, 69, 36, color);
      label(ctx, effect.id === 'comic-boom' ? 'BOOM!' : 'NOPE!', 0, 1, 34);
      ctx.restore();
      break;
    }

    case 'kiss-relay': {
      const travel = easeInOutCubic(Math.min(progress / 0.66, 1));
      const x = 191 + travel * 206;
      const y = 211 - Math.sin(travel * Math.PI) * 70;
      if (travel < 1) {
        // Soft ribbon wake behind flying heart
        for (let k = 1; k <= 3; k++) {
          const backT = Math.max(0, travel - k * 0.08);
          const bx = 191 + backT * 206;
          const by = 211 - Math.sin(backT * Math.PI) * 70;
          ctx.save();
          ctx.globalAlpha = (0.55 - k * 0.14) * fade;
          heart(ctx, bx, by, 14 - k * 3, '#ffd2e4');
          ctx.restore();
        }
        const beat = reducedMotion ? 1 : 1 + Math.sin(progress * 22) * 0.08;
        heart(ctx, x, y, 28 * beat, BERRY);
      } else {
        const pop = easeOutBack(Math.min(1, (progress - 0.66) * 4));
        const burstT = (progress - 0.66) / 0.34;
        heart(ctx, x, y, 34 * pop * (1 - burstT * 0.3), BERRY);
        physicsParticleBurst(ctx, x, y, burstT, [BERRY, color, '#ffd6e6', '#fff'], 'heart', {
          baseCount: 22, speed: 145, gravity: 45, reducedMotion,
        });
      }
      break;
    }

    case 'magic-wipe': {
      const sweep = easeInOutCubic(progress);
      const edge = sweep * (DEMO_WIDTH + 160) - 80;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.max(0, edge), DEMO_HEIGHT);
      ctx.clip();
      ctx.fillStyle = '#5340933b';
      ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);
      for (const x of [156, 484]) {
        polygon(ctx, [[x - 42, 128], [x + 6, 53], [x + 35, 128]], '#583986');
        ellipse(ctx, x, 127, 55, 8, '#583986');
        star(ctx, x + 4, 100, 14, '#ffdc75', 4, reducedMotion ? 0 : progress * 3);
      }
      ctx.restore();

      if (trail && trail.length >= 2) {
        drawSmoothRibbonTrail(ctx, trail, color, GOLD, fade, 22);
      }
      star(ctx, edge, 152, 31 * easeOutBack(Math.min(1, progress * 3)), '#fff3b6', 4, reducedMotion ? 0 : progress * 5);
      physicsParticleBurst(ctx, edge, 152, progress, [color, GOLD, '#fff'], 'spark', {
        baseCount: 20, speed: 120, gravity: -15, additive: true, reducedMotion,
      });
      break;
    }

    case 'power-up-duo': {
      const surge = easeOutExpo(progress);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const x of [156, 484]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 6;
        ctx.globalAlpha = 0.72 * fade;
        ctx.beginPath();
        ctx.ellipse(x, 187, 62 + surge * 38, 108 - surge * 8, 0, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle = '#e7ff9d';
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = 0.55 * fade;
        ctx.beginPath();
        ctx.ellipse(x, 187, 74 + surge * 46, 118 - surge * 6, 0, 0, TAU);
        ctx.stroke();

        const direction = x < 320 ? 1 : -1;
        star(ctx, x + direction * Math.min(surge * 164, 164), 115, 26, '#e7ff9d', 4, reducedMotion ? 0 : progress * 6);
      }
      ctx.restore();
      if (progress > 0.50) {
        const burstT = (progress - 0.50) / 0.50;
        star(ctx, 320, 115, 44 * easeOutBack(Math.min(1, burstT * 2.5)), '#e7ff9d', 4, reducedMotion ? 0 : burstT * 4);
        physicsParticleBurst(ctx, 320, 115, burstT, [color, '#e7ff9d', GOLD, '#fff'], 'spark', {
          baseCount: 24, speed: 175, gravity: -30, additive: true, reducedMotion,
        });
      }
      break;
    }

    case 'color-trail-wave': {
      if (trail && trail.length >= 2) {
        // Real hand smooth quadratic ribbon trail + trailing sparkle particles
        drawSmoothRibbonTrail(ctx, trail, BERRY, SKY, fade, 24);
        const head = trail[trail.length - 1];
        physicsParticleBurst(ctx, head.x * DEMO_WIDTH, head.y * DEMO_HEIGHT, progress, [BERRY, SKY, GOLD, '#fff'], 'spark', {
          baseCount: 18, speed: 110, gravity: -20, additive: true, reducedMotion,
        });
      } else {
        // Fallback procedural ribbon wave (demo preview & manual trigger)
        const distance = easeInOutCubic(Math.min(progress / 0.68, 1));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const [origin, direction, stroke] of [[220, 1, BERRY], [420, -1, SKY]] as const) {
          ctx.beginPath();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 10;
          ctx.lineCap = 'round';
          for (let index = 0; index <= 24; index += 1) {
            const point = (index / 24) * distance;
            const x = origin + direction * point * 100;
            const y = 212 + Math.sin(point * TAU) * 36 * direction;
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.restore();
        if (progress >= 0.62) {
          const burstT = (progress - 0.62) / 0.38;
          physicsParticleBurst(ctx, 320, 212, burstT, [BERRY, SKY, GOLD, '#fff'], 'spark', {
            baseCount: 22, speed: 150, gravity: 25, additive: true, reducedMotion,
          });
        }
      }
      break;
    }
  }

  ctx.restore();
}

export interface GestureVisual {
  effect: EffectDemo;
  progress: number;
  anchor?: { x: number; y: number; scale: number };
  trail?: readonly Point[];
  reducedMotion?: boolean;
}

// Paint the same animation over camera pixels, without the illustration backdrop.
export function drawLiveGestureEffect(
  ctx: CanvasRenderingContext2D,
  visual: GestureVisual | null,
  width: number,
  height: number,
) {
  if (!visual) return;
  ctx.save();
  ctx.scale(width / DEMO_WIDTH, height / DEMO_HEIGHT);
  if (visual.anchor && visual.effect.mode === 'solo' && (!visual.trail || visual.trail.length < 2)) {
    const { x, y, scale } = visual.anchor;
    ctx.translate(x * DEMO_WIDTH, y * DEMO_HEIGHT);
    ctx.scale(scale, scale);
    ctx.translate(-320, -194);
  }
  drawAnimation(ctx, visual.effect, visual.progress, visual.trail, Boolean(visual.reducedMotion));
  ctx.restore();
}

export function drawEffectDemo(
  ctx: CanvasRenderingContext2D,
  effect: EffectDemo,
  gestures: readonly [boolean, boolean],
  progress: number | null,
) {
  const duo = effect.mode === 'duo';
  ctx.clearRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);
  ctx.fillStyle = '#f5ebec';
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);
  if (duo) {
    ctx.fillStyle = '#e9edf8';
    ctx.fillRect(320, 0, 320, DEMO_HEIGHT);
    ctx.fillStyle = '#fff';
    ctx.fillRect(319, 0, 2, DEMO_HEIGHT);
  }

  ctx.fillStyle = '#18181b21';
  for (let x = 14; x < DEMO_WIDTH; x += 20) {
    for (let y = 14; y < DEMO_HEIGHT; y += 20) ctx.fillRect(x, y, 2, 2);
  }
  drawPerson(ctx, duo ? 156 : 320, false, gestures[0], effect.id, progress ?? 0);
  if (duo) {
    drawPerson(ctx, 484, true, gestures[1], effect.id, progress ?? 0);
    label(ctx, 'Peserta A', 156, 325, 20, '#fff');
    label(ctx, 'Peserta B', 484, 325, 20, '#fff');
  }
  if (progress !== null) drawAnimation(ctx, effect, progress, undefined, prefersReducedMotion());
  else if (gestures[0] && effect.id === 'kiss-relay') heart(ctx, 209, 210, 23, BERRY);
  else if (gestures[0] && effect.id === 'magic-wipe') {
    ctx.fillStyle = '#302636';
    ctx.fillRect(0, 0, 319, DEMO_HEIGHT);
    label(ctx, 'Kamera tertutup', 156, 180, 23, '#fff');
  }
}
