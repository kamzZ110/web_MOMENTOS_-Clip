const SNOW_LAYERS = [
  { count: 27, radius: [2, 6], speed: [12, 24], opacity: [0.28, 0.62], sway: [8, 18] },
  { count: 12, radius: [11, 18], speed: [20, 36], opacity: [0.32, 0.56], sway: [14, 26] },
  { count: 8, radius: [20, 29], speed: [27, 48], opacity: [0.44, 0.68], sway: [16, 34] },
] as const;

type SpriteShape = 'powder' | 'branched' | 'fringed';
type SnowLayer = (typeof SNOW_LAYERS)[number];

interface SnowParticle {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  sway: number;
  phase: number;
  swaySpeed: number;
  angle: number;
  spin: number;
  opacity: number;
  sprite: HTMLCanvasElement;
}

function randomBetween([min, max]: readonly [number, number]) {
  return min + Math.random() * (max - min);
}

function makeSnowSprite(shape: SpriteShape) {
  const sprite = document.createElement('canvas');
  const center = 64;
  sprite.width = sprite.height = center * 2;
  const ctx = sprite.getContext('2d');
  if (!ctx) return sprite;
  ctx.translate(center, center);

  if (shape === 'powder') {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, center);
    glow.addColorStop(0, '#E7F5FF');
    glow.addColorStop(0.32, '#C8E1F7');
    glow.addColorStop(0.58, 'rgba(164, 200, 236, 0.46)');
    glow.addColorStop(1, 'rgba(164, 200, 236, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-center, -center, sprite.width, sprite.height);
    return sprite;
  }

  ctx.beginPath();
  for (let arm = 0; arm < 6; arm++) {
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -54);
    ctx.moveTo(-14, -42);
    ctx.lineTo(0, -29);
    ctx.lineTo(14, -42);
    if (shape === 'fringed') {
      ctx.moveTo(-8, -51);
      ctx.lineTo(0, -43);
      ctx.lineTo(8, -51);
    }
    ctx.rotate(Math.PI / 3);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#EEF7FF';
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#79A9D8';
  ctx.stroke();
  return sprite;
}

function makeParticle(
  layer: SnowLayer,
  sprites: readonly HTMLCanvasElement[],
  width: number,
  height: number,
): SnowParticle {
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    radius: randomBetween(layer.radius),
    speed: randomBetween(layer.speed),
    drift: randomBetween([-10, 14]),
    sway: randomBetween(layer.sway),
    phase: Math.random() * Math.PI * 2,
    swaySpeed: randomBetween([0.45, 1.05]),
    angle: Math.random() * Math.PI * 2,
    spin: randomBetween([-0.36, 0.36]),
    opacity: randomBetween(layer.opacity),
    sprite: sprites[Math.floor(Math.random() * sprites.length)],
  };
}

export function startSnowfall(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const powder = makeSnowSprite('powder');
  const crystals = [makeSnowSprite('branched'), makeSnowSprite('fringed')];
  const layers = SNOW_LAYERS.map((layer, index) => ({
    layer,
    sprites: index === 0 ? [powder] : crystals,
    particles: [] as SnowParticle[],
  }));
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let previousTime: number | undefined;
  let frameId = 0;

  function resize() {
    const previousWidth = width;
    const previousHeight = height;
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);

    const density = Math.max(0.58, Math.min(1.15, Math.sqrt((width * height) / 1_000_000)));
    for (const { layer, sprites, particles } of layers) {
      const count = Math.round(layer.count * density);
      particles.length = Math.min(particles.length, count);
      for (const particle of particles) {
        particle.x *= width / previousWidth;
        particle.y *= height / previousHeight;
      }
      while (particles.length < count) {
        particles.push(makeParticle(layer, sprites, width, height));
      }
    }
  }

  function render(time: number) {
    const seconds = Math.min((time - (previousTime ?? time)) / 1000, 0.05);
    previousTime = time;

    ctx.save();
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    for (const { particles } of layers) {
      for (const p of particles) {
        const { radius } = p;
        p.y += p.speed * seconds;
        p.x += p.drift * seconds;
        p.phase += p.swaySpeed * seconds;
        p.angle += p.spin * seconds;

        if (p.y > height + radius) {
          p.y = -radius;
          p.x = Math.random() * width;
        }
        const x = p.x + Math.sin(p.phase) * p.sway;
        if (x > width + radius) p.x -= width + 2 * radius;
        if (x < -radius) p.x += width + 2 * radius;

        const edgeFade = Math.min(1, (p.y + radius) / 28, (height + radius - p.y) / 28);
        ctx.save();
        ctx.globalAlpha = p.opacity * edgeFade;
        ctx.translate(x, p.y);
        ctx.rotate(p.angle);
        ctx.drawImage(p.sprite, -radius, -radius, 2 * radius, 2 * radius);
        ctx.restore();
      }
    }

    ctx.restore();
    frameId = window.requestAnimationFrame(render);
  }

  function updateMotion() {
    window.cancelAnimationFrame(frameId);
    previousTime = undefined;
    if (motionPreference.matches) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else if (!document.hidden) {
      frameId = window.requestAnimationFrame(render);
    }
  }

  resize();
  updateMotion();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', updateMotion);
  motionPreference.addEventListener('change', updateMotion);

  return () => {
    window.cancelAnimationFrame(frameId);
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', updateMotion);
    motionPreference.removeEventListener('change', updateMotion);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}
