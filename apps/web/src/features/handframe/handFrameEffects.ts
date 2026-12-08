import type {
  HandFrameChromeId,
  HandFrameFilterId,
  HandFrameGeometry,
} from '@momentos/shared';

export interface HandFrameFilterPreset {
  id: HandFrameFilterId;
  name: string;
  badge: string;
  color: string;
  css?: string;
}

export const HAND_FRAME_FILTERS: HandFrameFilterPreset[] = [
  { id: 'mono-ink', name: 'Mono Ink', badge: 'B&W', color: '#55616e', css: 'grayscale(1) contrast(1.15)' },
  { id: 'golden-hour', name: 'Golden Hour', badge: 'Warm', color: '#cc905f', css: 'sepia(.65) saturate(1.35)' },
  { id: 'blue-hour', name: 'Blue Hour', badge: 'Cool', color: '#7299c0', css: 'grayscale(.65) sepia(.55) hue-rotate(153deg)' },
  { id: 'negative', name: 'Negative', badge: 'Invert', color: '#bb81b6', css: 'invert(1)' },
  { id: 'pixelate', name: 'Pixel Pop', badge: '8-Bit', color: '#4f9ef8' },
  { id: 'halftone-red', name: 'Halftone Red', badge: 'Zine', color: '#e11d48' },
  { id: 'retro-dither', name: 'Retro Dither', badge: 'Dot', color: '#7a9e7e' },
];

export interface HandFrameChromePreset {
  id: HandFrameChromeId;
  name: string;
  tag: string;
  description: string;
}

export const HAND_FRAME_CHROMES: HandFrameChromePreset[] = [
  { id: 'viewfinder', name: 'Viewfinder', tag: 'Clean', description: 'Bingkai siku kamera minimalis.' },
  { id: 'retro-window', name: 'Retro OS', tag: '90s', description: 'Jendela retro klasik ala desktop 90-an.' },
  { id: 'magazine-cover', name: 'Zine Cover', tag: 'Editorial', description: 'Sampul majalah dengan judul tebal & stiker.' },
  { id: 'pixel-border', name: 'Pixel Pop', tag: 'Arcade', description: 'Bingkai piksel bertingkat dengan sudut tegas.' },
];

export function getHandFrameFilter(id: HandFrameFilterId): HandFrameFilterPreset {
  return HAND_FRAME_FILTERS.find((f) => f.id === id) ?? HAND_FRAME_FILTERS[0];
}

export function getHandFrameChrome(id: HandFrameChromeId): HandFrameChromePreset {
  return HAND_FRAME_CHROMES.find((c) => c.id === id) ?? HAND_FRAME_CHROMES[0];
}

// Reusable scratch canvas for pixelate effect to avoid per-frame allocations.
let pixelScratch: HTMLCanvasElement | null = null;
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

/**
 * Applies a Hand Frame filter to `cropCanvas` in-place (Safari-safe without requiring `ctx.filter`).
 */
export function applyHandFrameFilter(
  cropCanvas: HTMLCanvasElement,
  filterId: HandFrameFilterId,
): void {
  const w = cropCanvas.width;
  const h = cropCanvas.height;
  const ctx = cropCanvas.getContext('2d');
  if (!ctx || w < 2 || h < 2) return;

  if (filterId === 'pixelate') {
    const block = Math.max(7, Math.round(Math.min(w, h) / 28));
    const sw = Math.max(8, Math.round(w / block));
    const sh = Math.max(8, Math.round(h / block));
    pixelScratch ??= document.createElement('canvas');
    pixelScratch.width = sw;
    pixelScratch.height = sh;
    const sctx = pixelScratch.getContext('2d');
    if (!sctx) return;
    sctx.imageSmoothingEnabled = false;
    sctx.clearRect(0, 0, sw, sh);
    sctx.drawImage(cropCanvas, 0, 0, sw, sh);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(pixelScratch, 0, 0, sw, sh, 0, 0, w, h);
    ctx.restore();
    return;
  }

  if (filterId === 'halftone-red') {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const step = Math.max(6, Math.round(Math.min(w, h) / 38));
    ctx.fillStyle = '#140c11';
    ctx.fillRect(0, 0, w, h);
    for (let y = Math.floor(step / 2); y < h; y += step) {
      for (let x = Math.floor(step / 2); x < w; x += step) {
        const idx = (y * w + x) * 4;
        const lum = (0.213 * data[idx] + 0.715 * data[idx + 1] + 0.072 * data[idx + 2]) / 255;
        const radius = Math.max(0.7, lum * step * 0.56);
        ctx.fillStyle = lum > 0.72 ? '#ffe4ea' : lum > 0.42 ? '#f43f5e' : '#be123c';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (filterId === 'retro-dither') {
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const lum = 0.213 * d[i] + 0.715 * d[i + 1] + 0.072 * d[i + 2];
        const threshold = ((BAYER_4X4[(y & 3) * 4 + (x & 3)] + 0.5) / 16) * 255;
        const on = lum > threshold;
        d[i] = on ? 250 : 28;
        d[i + 1] = on ? 245 : 32;
        d[i + 2] = on ? 232 : 44;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  // Pixel-level fallback for color grades (works identically on Chrome, Edge, Safari)
  const imgData = ctx.getImageData(0, 0, w, h);
  const p = imgData.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i];
    const g = p[i + 1];
    const b = p[i + 2];
    const l = 0.213 * r + 0.715 * g + 0.072 * b;
    if (filterId === 'negative') {
      p[i] = 255 - r;
      p[i + 1] = 255 - g;
      p[i + 2] = 255 - b;
    } else if (filterId === 'golden-hour') {
      p[i] = Math.min(255, l * 1.17 + 8);
      p[i + 1] = Math.min(255, l * 1.02);
      p[i + 2] = Math.min(255, l * 0.79);
    } else if (filterId === 'blue-hour') {
      p[i] = Math.min(255, l * 0.83);
      p[i + 1] = Math.min(255, l);
      p[i + 2] = Math.min(255, l * 1.16 + 6);
    } else {
      // mono-ink with crisp contrast
      const c = Math.max(0, Math.min(255, (l - 128) * 1.15 + 128));
      p[i] = c;
      p[i + 1] = c;
      p[i + 2] = c;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Draws the themed frame chrome inside a centered, rotated frame (`-w/2, -h/2, w, h`).
 */
export function drawHandFrameChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  chromeId: HandFrameChromeId,
  options: {
    slotIndex?: number;
    state?: 'composing' | 'locked' | 'active' | 'final';
    label?: string;
  } = {},
): void {
  const { slotIndex = 0, state = 'final', label } = options;
  const x = -w / 2;
  const y = -h / 2;

  ctx.save();
  if (chromeId === 'retro-window') {
    const barH = Math.max(18, Math.min(28, Math.round(h * 0.12)));
    // Outer retro bevel border
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = '#f4f4f5';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);

    // Classic OS title bar
    ctx.fillStyle = state === 'locked' || state === 'active' ? '#3b82f6' : '#c93b6b';
    ctx.fillRect(x + 2, y + 2, w - 4, barH);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(10, Math.round(barH * 0.52))}px ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const title = label ?? `momentos_0${slotIndex + 1}.jpg`;
    ctx.fillText(title, x + 9, y + 2 + barH / 2, Math.max(40, w - 68));

    // Window buttons (- [] x)
    const btnS = Math.max(11, barH - 6);
    const icons = ['_', '□', '×'];
    icons.forEach((sym, i) => {
      const bx = x + w - 6 - (3 - i) * (btnS + 3);
      const by = y + 2 + (barH - btnS) / 2;
      ctx.fillStyle = '#e4e4e7';
      ctx.fillRect(bx, by, btnS, btnS);
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx, by, btnS, btnS);
      ctx.fillStyle = '#18181b';
      ctx.textAlign = 'center';
      ctx.font = `700 ${Math.max(9, Math.round(btnS * 0.72))}px sans-serif`;
      ctx.fillText(sym, bx + btnS / 2, by + btnS / 2 + 0.5);
    });
  } else if (chromeId === 'magazine-cover') {
    const headerH = Math.max(22, Math.min(44, Math.round(h * 0.17)));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);

    // Bold top masthead
    ctx.fillStyle = 'rgba(24, 24, 27, 0.78)';
    ctx.fillRect(x, y, w, headerH);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(13, Math.round(headerH * 0.62))}px "Outfit", sans-serif`;
    ctx.fillText('MOMENTOS', 0, y + headerH / 2 + 1, Math.max(40, w - 20));

    // Bottom editorial ribbon + round badge
    const footerH = Math.max(16, Math.round(h * 0.1));
    ctx.fillStyle = 'rgba(201, 59, 107, 0.9)';
    ctx.fillRect(x, y + h - footerH, w, footerH);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(9, Math.round(footerH * 0.55))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(`ISSUE #0${slotIndex + 1} · LIVE CUT`, 0, y + h - footerH / 2 + 0.5, Math.max(40, w - 24));

    const badgeR = Math.max(12, Math.min(20, Math.round(Math.min(w, h) * 0.08)));
    ctx.fillStyle = '#faf7f2';
    ctx.beginPath();
    ctx.arc(x + w - badgeR - 10, y + h - footerH - badgeR - 6, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = '#c93b6b';
    ctx.font = `800 ${Math.max(8, Math.round(badgeR * 0.62))}px ui-monospace, monospace`;
    ctx.fillText('CLIP', x + w - badgeR - 10, y + h - footerH - badgeR - 5.5);
  } else if (chromeId === 'pixel-border') {
    const px = 6;
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = px;
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = state === 'active' || state === 'locked' ? '#7ab3ef' : '#faf7f2';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);

    // Corner pixel blocks
    const block = Math.max(8, Math.min(14, Math.round(Math.min(w, h) * 0.05)));
    ctx.fillStyle = '#c93b6b';
    for (const cx of [x - 2, x + w - block + 2]) {
      for (const cy of [y - 2, y + h - block + 2]) {
        ctx.fillRect(cx, cy, block, block);
        ctx.strokeStyle = '#18181b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx, cy, block, block);
      }
    }
  } else {
    // Viewfinder (clean glowing corners)
    const accent =
      state === 'locked' || state === 'active'
        ? '#9ef0c8'
        : state === 'final'
        ? '#fff8e9'
        : '#fff6df';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 5;
    ctx.strokeStyle = accent;
    ctx.lineWidth = state === 'final' ? 3 : 2;
    ctx.strokeRect(x, y, w, h);
    if (state !== 'final') {
      const arm = Math.min(18, w * 0.16, h * 0.16);
      ctx.lineWidth = 5;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * (w / 2 - arm), sy * (h / 2));
          ctx.lineTo(sx * (w / 2), sy * (h / 2));
          ctx.lineTo(sx * (w / 2), sy * (h / 2 - arm));
          ctx.stroke();
        }
      }
    }
  }
  ctx.restore();
}

/**
 * Draws a pre-cropped raw image/canvas onto `targetCanvas` with its filter and chrome applied.
 */
export function renderStyledCropCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  w: number,
  h: number,
  filterId: HandFrameFilterId,
  chromeId: HandFrameChromeId,
  slotIndex = 0,
): HTMLCanvasElement {
  const cw = Math.max(2, Math.round(w));
  const ch = Math.max(2, Math.round(h));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(source, 0, 0, cw, ch);
  applyHandFrameFilter(canvas, filterId);
  ctx.save();
  ctx.translate(cw / 2, ch / 2);
  drawHandFrameChrome(ctx, cw, ch, chromeId, { slotIndex, state: 'final' });
  ctx.restore();
  return canvas;
}

/**
 * Places a styled crop canvas onto a target context at the frame's center and angle.
 */
export function placeStyledFrame(
  ctx: CanvasRenderingContext2D,
  cropCanvas: HTMLCanvasElement,
  geometry: HandFrameGeometry,
): void {
  ctx.save();
  ctx.translate(geometry.x, geometry.y);
  ctx.rotate(geometry.angle);
  ctx.drawImage(cropCanvas, -geometry.w / 2, -geometry.h / 2, geometry.w, geometry.h);
  ctx.restore();
}
