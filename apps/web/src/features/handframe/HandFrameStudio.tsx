import { useEffect, useRef, useState } from 'react';
import type {
  HandFrameChromeId,
  HandFrameFilterId,
  HandFrameSessionData,
} from '@momentos/shared';
import { useDemoCamera } from '../flipbook/DemoCamera';
import { useHandTracking } from '../flipbook/useFaceAccessoryTracking';
import { hasCameraFrame } from '../../lib/cameraAccessories';
import {
  GRACE_MS,
  HEIGHT,
  HOLD_LOCK_MS,
  INITIAL,
  MAX_SLOTS,
  WIDTH,
  clamp,
  exposeCrop,
  extractRawCrop,
  fitFrame,
  lerpFrame,
  placeCrop,
  readCamera,
  readHands,
  stable,
  surface,
  type Frame,
} from './handFrame';
import {
  HAND_FRAME_CHROMES,
  HAND_FRAME_FILTERS,
  drawHandFrameChrome,
  getHandFrameChrome,
  getHandFrameFilter,
  renderStyledCropCanvas,
} from './handFrameEffects';
import './handFrame.css';

export type HandFrameRetakeTarget =
  | { kind: 'main' }
  | { kind: 'slot'; slotIndex: number };

export interface HandFrameStudioProps {
  onBack: () => void;
  onComplete: (session: HandFrameSessionData) => void;
  initialSession?: HandFrameSessionData | null;
  retakeTarget?: HandFrameRetakeTarget | null;
}

type Phase = 'compose' | 'slot-locked' | 'main' | 'slot';

interface DraftSlot {
  id: string;
  geometry: Frame;
  filterId: HandFrameFilterId;
  chromeId: HandFrameChromeId;
  rawCropDataUrl?: string;
  styledCropDataUrl?: string;
}

const phaseTitles: Record<Phase, string> = {
  compose: 'Bentuk & atur frame',
  'slot-locked': 'Frame terkunci',
  main: 'Foto utama (kamera penuh)',
  slot: 'Pose di dalam frame',
};

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar'));
    img.src = src;
  });
}

export function HandFrameStudio({
  onBack,
  onComplete,
  initialSession,
  retakeTarget,
}: HandFrameStudioProps) {
  const camera = useDemoCamera(1280, 720);
  const [manual, setManual] = useState(false);
  const [trackingRetry, setTrackingRetry] = useState(0);
  const [phase, setPhase] = useState<Phase>(() =>
    retakeTarget ? (retakeTarget.kind === 'main' ? 'main' : 'slot') : 'compose',
  );
  const [hud, setHud] = useState({
    count: retakeTarget?.kind === 'main' ? 5 : retakeTarget?.kind === 'slot' ? 3 : 0,
    progress: 0,
    found: false,
    slotCount: initialSession?.slots.length ?? 0,
    activeSlotIndex: retakeTarget?.kind === 'slot' ? retakeTarget.slotIndex : 0,
    filterId: (initialSession?.slots[0]?.filterId ?? 'pixelate') as HandFrameFilterId,
    chromeId: (initialSession?.slots[0]?.chromeId ?? 'retro-window') as HandFrameChromeId,
  });
  const [message, setMessage] = useState('');

  const live = useRef({
    phase: (retakeTarget ? (retakeTarget.kind === 'main' ? 'main' : 'slot') : 'compose') as Phase,
    displayFrame: { ...INITIAL },
    targetFrame: { ...INITIAL },
    filterIdx: 4, // Pixel Pop
    chromeIdx: 1, // Retro OS
    anchor: null as Frame | null,
    holdMs: 0,
    lastTickAt: performance.now(),
    lastHandsAt: -Infinity,
    pinched: false,
    handsVisible: false,
    manualHold: false,
    deadline:
      retakeTarget?.kind === 'main'
        ? performance.now() + 5000
        : retakeTarget?.kind === 'slot'
        ? performance.now() + 3000
        : 0,
    slots: (initialSession?.slots.map((s) => ({
      id: s.id,
      geometry: { ...s.geometry },
      filterId: s.filterId,
      chromeId: s.chromeId,
      rawCropDataUrl: s.rawCropDataUrl,
      styledCropDataUrl: s.styledCropDataUrl,
    })) ?? []) as DraftSlot[],
    activeSlotIndex: retakeTarget?.kind === 'slot' ? retakeTarget.slotIndex : 0,
    mainImageDataUrl: initialSession?.mainImageDataUrl ?? '',
    toastText: '',
    toastUntil: 0,
  });

  const tracking = useHandTracking(
    camera.videoRef,
    camera.ready && !manual && phase === 'compose',
    null,
    trackingRetry,
  );

  const output = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  const cachedImgs = useRef<Record<string, HTMLImageElement>>({});
  useEffect(() => {
    initialSession?.slots.forEach((s) => {
      if (s.styledCropDataUrl && !cachedImgs.current[s.id]) {
        void loadImg(s.styledCropDataUrl).then((img) => {
          cachedImgs.current[s.id] = img;
        });
      }
    });
  }, [initialSession]);

  const setToast = (text: string) => {
    live.current.toastText = text;
    live.current.toastUntil = performance.now() + 1300;
  };

  const resetCompose = (keepLockedSlots = true) => {
    const m = live.current;
    m.phase = 'compose';
    m.anchor = null;
    m.holdMs = 0;
    m.manualHold = false;
    m.pinched = false;
    m.handsVisible = false;
    if (!keepLockedSlots) {
      m.slots = [];
      m.mainImageDataUrl = '';
      m.activeSlotIndex = 0;
    }
    setPhase('compose');
  };

  const lockCurrentSlot = () => {
    const m = live.current;
    const filter = HAND_FRAME_FILTERS[m.filterIdx];
    const chrome = HAND_FRAME_CHROMES[m.chromeIdx];
    const newSlot: DraftSlot = {
      id: `slot-${Date.now()}-${m.slots.length}`,
      geometry: { ...m.displayFrame },
      filterId: filter.id,
      chromeId: chrome.id,
    };
    m.slots = [...m.slots, newSlot].slice(0, MAX_SLOTS);
    m.anchor = null;
    m.holdMs = 0;
    m.manualHold = false;
    m.phase = 'slot-locked';
    setPhase('slot-locked');
    setMessage(
      m.slots.length < MAX_SLOTS
        ? `Frame #${m.slots.length} terkunci! Kamu bisa langsung foto atau tambah frame ke-2.`
        : `2 frame terkunci! Klik Mulai Foto untuk mengambil gambar.`,
    );
  };

  const startCaptureSequence = () => {
    const m = live.current;
    if (m.slots.length === 0) return;
    m.phase = 'main';
    m.activeSlotIndex = 0;
    m.deadline = performance.now() + 5000;
    setPhase('main');
    setMessage('');
  };

  const addSecondSlot = () => {
    const m = live.current;
    if (m.slots.length >= MAX_SLOTS) return;
    m.displayFrame = fitFrame({
      ...INITIAL,
      x: clamp(m.slots[0].geometry.x > WIDTH * 0.5 ? WIDTH * 0.3 : WIDTH * 0.7, 240, WIDTH - 240),
      y: HEIGHT * 0.52,
    });
    m.targetFrame = { ...m.displayFrame };
    m.filterIdx = (m.filterIdx + 1) % HAND_FRAME_FILTERS.length;
    m.chromeIdx = (m.chromeIdx + 1) % HAND_FRAME_CHROMES.length;
    resetCompose(true);
    setMessage('Bentuk kotak frame ke-2 dengan tanganmu lalu tahan 2 detik.');
  };

  const removeLastSlotAndRecompose = () => {
    const m = live.current;
    if (m.slots.length > 0) {
      const last = m.slots[m.slots.length - 1];
      m.displayFrame = { ...last.geometry };
      m.targetFrame = { ...last.geometry };
      m.slots = m.slots.slice(0, -1);
    }
    resetCompose(true);
    setMessage('Atur ulang posisi frame lalu tahan 2 detik.');
  };

  useEffect(() => {
    const display = output.current;
    const ctx = display?.getContext('2d');
    if (!ctx || !camera.ready) return;

    const raw = surface();
    const inset = surface();
    const rawCrop = surface();
    let raf = 0;
    let lastRender = -Infinity;
    let lastVideoTime = -1;
    let advancedAt = performance.now();
    let prevHudKey = '';

    const suspend = () => {
      if (!document.hidden) return;
      const m = live.current;
      if (m.phase === 'compose') {
        m.anchor = null;
        m.holdMs = 0;
        m.manualHold = false;
        setMessage('Dijeda saat berpindah tab. Tunjukkan tangan lagi saat kembali.');
      } else if (m.phase === 'main' || m.phase === 'slot') {
        if (retakeTarget) {
          m.deadline = performance.now() + 5000;
        } else {
          m.phase = 'slot-locked';
          setPhase('slot-locked');
        }
        setMessage('Countdown dijeda karena tab tidak aktif.');
      }
    };
    document.addEventListener('visibilitychange', suspend);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden || now - lastRender < 16) return;
      const dt = Math.min(100, Math.max(1, now - live.current.lastTickAt));
      live.current.lastTickAt = now;
      lastRender = now;

      const m = live.current;
      const video = camera.videoRef.current;
      if (video && video.currentTime !== lastVideoTime) {
        advancedAt = now;
        lastVideoTime = video.currentTime;
      }
      if (
        !hasCameraFrame(video) ||
        video.paused ||
        now - advancedAt > 1100 ||
        (video.srcObject as MediaStream | null)?.getVideoTracks()[0]?.readyState === 'ended'
      ) {
        setMessage('Video terjeda. Periksa atau buka ulang kamera.');
        return;
      }

      const sample = tracking.sample.current;
      const hands =
        m.phase === 'compose' && !manual && sample && now - sample.time < 350
          ? readHands(sample.result.landmarks, video.videoWidth, video.videoHeight)
          : null;

      if (m.phase === 'compose') {
        if (hands) {
          m.lastHandsAt = now;
          if (!m.pinched && hands.pinch < 0.32) {
            m.filterIdx = (m.filterIdx + 1) % HAND_FRAME_FILTERS.length;
            m.pinched = true;
            setToast(`Filter: ${HAND_FRAME_FILTERS[m.filterIdx].name}`);
          } else if (hands.pinch > 0.55) {
            m.pinched = false;
          }
          if (!m.pinched || !m.handsVisible) {
            m.targetFrame = hands.frame;
          }
          m.handsVisible = true;
        } else if (now - m.lastHandsAt > GRACE_MS) {
          m.pinched = false;
          m.handsVisible = false;
        }

        if (manual || m.handsVisible) {
          m.displayFrame = lerpFrame(m.displayFrame, m.targetFrame, manual ? 1 : 0.28);
        }

        const withinGrace = !manual && now - m.lastHandsAt <= GRACE_MS;
        const activelyHolding = manual ? m.manualHold : m.handsVisible && !m.pinched;
        if (activelyHolding) {
          if (!m.anchor || !stable(m.anchor, m.displayFrame)) {
            m.anchor = { ...m.displayFrame };
            m.holdMs = 0;
          } else {
            m.holdMs += dt;
          }
          if (m.holdMs >= HOLD_LOCK_MS) {
            m.displayFrame = m.anchor;
            lockCurrentSlot();
          }
        } else if (!withinGrace) {
          m.anchor = null;
          m.holdMs = 0;
        }
      }

      readCamera(raw, video);
      ctx.drawImage(raw, 0, 0);

      if (m.phase === 'main' && now >= m.deadline) {
        m.mainImageDataUrl = raw.toDataURL('image/png');
        if (retakeTarget?.kind === 'main') {
          cancelAnimationFrame(raf);
          completeRef.current({
            canvasWidth: WIDTH,
            canvasHeight: HEIGHT,
            mainImageDataUrl: m.mainImageDataUrl,
            slots: m.slots,
            editorLayout: initialSession?.editorLayout ?? 'hand-overlay',
          });
          return;
        }
        m.phase = 'slot';
        m.activeSlotIndex = 0;
        m.deadline = now + 3000;
        setPhase('slot');
      }

      m.slots.forEach((slot, idx) => {
        const isCurrentSlotCapture = m.phase === 'slot' && idx === m.activeSlotIndex;
        if (m.phase === 'main') {
          ctx.save();
          ctx.globalAlpha = 0.26;
          ctx.translate(slot.geometry.x, slot.geometry.y);
          ctx.rotate(slot.geometry.angle);
          drawHandFrameChrome(ctx, slot.geometry.w, slot.geometry.h, slot.chromeId, {
            slotIndex: idx,
            state: 'composing',
          });
          ctx.restore();
          return;
        }

        if (m.phase === 'slot' && idx < m.activeSlotIndex && cachedImgs.current[slot.id]) {
          ctx.save();
          ctx.globalAlpha = 0.85;
          ctx.translate(slot.geometry.x, slot.geometry.y);
          ctx.rotate(slot.geometry.angle);
          ctx.drawImage(
            cachedImgs.current[slot.id],
            -slot.geometry.w / 2,
            -slot.geometry.h / 2,
            slot.geometry.w,
            slot.geometry.h,
          );
          ctx.restore();
          return;
        }

        if (m.phase === 'slot' && idx > m.activeSlotIndex) {
          ctx.save();
          ctx.globalAlpha = 0.22;
          ctx.translate(slot.geometry.x, slot.geometry.y);
          ctx.rotate(slot.geometry.angle);
          drawHandFrameChrome(ctx, slot.geometry.w, slot.geometry.h, slot.chromeId, {
            slotIndex: idx,
            state: 'composing',
          });
          ctx.restore();
          return;
        }

        exposeCrop(raw, inset, slot.geometry, slot.filterId);
        placeCrop(ctx, inset, slot.geometry);
        ctx.save();
        ctx.translate(slot.geometry.x, slot.geometry.y);
        ctx.rotate(slot.geometry.angle);
        drawHandFrameChrome(ctx, slot.geometry.w, slot.geometry.h, slot.chromeId, {
          slotIndex: idx,
          state: isCurrentSlotCapture ? 'active' : 'locked',
        });
        ctx.restore();
      });

      if (m.phase === 'slot' && now >= m.deadline) {
        const activeSlot = m.slots[m.activeSlotIndex];
        if (activeSlot) {
          extractRawCrop(raw, rawCrop, activeSlot.geometry);
          const rawUrl = rawCrop.toDataURL('image/png');
          const styledCanvas = renderStyledCropCanvas(
            rawCrop,
            activeSlot.geometry.w,
            activeSlot.geometry.h,
            activeSlot.filterId,
            activeSlot.chromeId,
            m.activeSlotIndex,
          );
          const styledUrl = styledCanvas.toDataURL('image/png');
          activeSlot.rawCropDataUrl = rawUrl;
          activeSlot.styledCropDataUrl = styledUrl;
          void loadImg(styledUrl).then((img) => {
            cachedImgs.current[activeSlot.id] = img;
          });
        }

        const isSingleRetake = retakeTarget?.kind === 'slot';
        if (isSingleRetake || m.activeSlotIndex + 1 >= m.slots.length) {
          cancelAnimationFrame(raf);
          completeRef.current({
            canvasWidth: WIDTH,
            canvasHeight: HEIGHT,
            mainImageDataUrl: m.mainImageDataUrl,
            slots: m.slots,
            editorLayout: initialSession?.editorLayout ?? 'hand-overlay',
          });
          return;
        }
        m.activeSlotIndex += 1;
        m.deadline = now + 3000;
      }

      const showDraftFrame =
        m.phase === 'compose' && (manual || now - m.lastHandsAt <= GRACE_MS);
      if (showDraftFrame) {
        const activeFilter = HAND_FRAME_FILTERS[m.filterIdx];
        const activeChrome = HAND_FRAME_CHROMES[m.chromeIdx];
        exposeCrop(raw, inset, m.displayFrame, activeFilter.id);
        placeCrop(ctx, inset, m.displayFrame);

        ctx.save();
        ctx.translate(m.displayFrame.x, m.displayFrame.y);
        ctx.rotate(m.displayFrame.angle);
        drawHandFrameChrome(ctx, m.displayFrame.w, m.displayFrame.h, activeChrome.id, {
          slotIndex: m.slots.length,
          state: m.holdMs > 80 ? 'active' : 'composing',
        });
        ctx.restore();

        if (now < m.toastUntil && m.toastText) {
          ctx.save();
          ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
          const tw = ctx.measureText(m.toastText).width + 28;
          const bx = clamp(m.displayFrame.x - tw / 2, 16, WIDTH - tw - 16);
          const by = clamp(m.displayFrame.y - m.displayFrame.h / 2 - 42, 14, HEIGHT - 48);
          ctx.fillStyle = 'rgba(24, 24, 27, 0.88)';
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, 32, 16);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(m.toastText, bx + tw / 2, by + 16);
          ctx.restore();
        }
      }

      const nextHud = {
        count: m.phase === 'main' || m.phase === 'slot' ? Math.max(1, Math.ceil((m.deadline - now) / 1000)) : 0,
        progress: Math.round(clamp(m.holdMs / HOLD_LOCK_MS, 0, 1) * 100),
        found: m.handsVisible,
        slotCount: m.slots.length,
        activeSlotIndex: m.activeSlotIndex,
        filterId: HAND_FRAME_FILTERS[m.filterIdx].id,
        chromeId: HAND_FRAME_CHROMES[m.chromeIdx].id,
      };
      const hudKey = JSON.stringify(nextHud);
      if (hudKey !== prevHudKey) {
        prevHudKey = hudKey;
        setHud(nextHud);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', suspend);
    };
  }, [camera.ready, camera.videoRef, manual, tracking.sample, retakeTarget, initialSession]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * WIDTH) / rect.width,
      y: ((event.clientY - rect.top) * HEIGHT) / rect.height,
    };
  };

  const busy = phase === 'main' || phase === 'slot';
  const currentFilter = getHandFrameFilter(hud.filterId);
  const currentChrome = getHandFrameChrome(hud.chromeId);

  const helpText =
    phase === 'slot-locked'
      ? hud.slotCount < MAX_SLOTS
        ? `Frame #1 siap! Klik "Mulai Foto" atau tambah Frame ke-2.`
        : `2 frame siap! Klik "Mulai Foto" untuk mengambil gambar utama lalu 2 frame berurutan.`
      : manual
      ? 'Geser frame dengan sentuhan/tombol arah, atur ukuran/rotasi & filter, lalu klik Kunci Frame.'
      : tracking.status === 'unavailable'
      ? 'Pelacakan tangan belum tersedia di perangkat ini. Coba ulangi atau pakai kontrol sentuh.'
      : tracking.status === 'loading'
      ? 'Menyiapkan deteksi tangan MediaPipe…'
      : hud.found
      ? 'Tahan posisi stabil selama 2 detik untuk mengunci frame · Cubit untuk ganti filter.'
      : 'Bentuk bingkai dengan telunjuk dan jempol kedua tangan di depan kamera.';

  return (
    <section className="hand-studio">
      <button className="btn" type="button" onClick={onBack}>
        {retakeTarget ? 'Kembali ke Editor' : 'Kembali ke pilihan booth'}
      </button>

      <header>
        <span className="hand-kicker">GESTURE BOOTH · SOLO · MAKS {MAX_SLOTS} FRAME</span>
        <h1>
          Frame <em>Tangan</em>
        </h1>
        <p>
          Bentuk kotak dengan telunjuk &amp; jempol kedua tangan, cubit untuk ganti filter, tahan 2
          detik untuk mengunci (maksimal 2 frame), lalu lanjutkan ke Editor Momentos.
        </p>
      </header>

      <div className="hand-console">
        <div className="hand-panel-top">
          <strong>
            {phase === 'slot'
              ? `Pose di Frame #${hud.activeSlotIndex + 1}`
              : phase === 'compose'
              ? `${phaseTitles.compose} (#${hud.slotCount + 1}/${MAX_SLOTS})`
              : phaseTitles[phase]}
          </strong>
          <span>
            {phase === 'main'
              ? 'Kamera penuh (5d)'
              : `${currentChrome.name} · ${currentFilter.name}`}
          </span>
        </div>

        <div className="hand-view">
          <video
            className="hand-source"
            ref={camera.videoRef}
            autoPlay
            playsInline
            muted
            onPlaying={() => camera.setReady(true)}
          />
          <canvas
            ref={output}
            width={WIDTH}
            height={HEIGHT}
            aria-label="Pratinjau kamera dan area frame gestur"
            tabIndex={manual && phase === 'compose' ? 0 : -1}
            style={{ touchAction: manual ? 'none' : 'pan-y' }}
            onPointerDown={(e) => {
              if (!manual || phase !== 'compose') return;
              const p = point(e);
              const f = live.current.targetFrame;
              drag.current = { dx: f.x - p.x, dy: f.y - p.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag.current || phase !== 'compose') return;
              const p = point(e);
              const next = fitFrame({
                ...live.current.targetFrame,
                x: p.x + drag.current.dx,
                y: p.y + drag.current.dy,
              });
              live.current.targetFrame = next;
              live.current.displayFrame = next;
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onKeyDown={(e) => {
              if (
                !manual ||
                phase !== 'compose' ||
                !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
              ) {
                return;
              }
              e.preventDefault();
              const f = live.current.targetFrame;
              const next = fitFrame({
                ...f,
                x: f.x + (e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0),
                y: f.y + (e.key === 'ArrowUp' ? -16 : e.key === 'ArrowDown' ? 16 : 0),
              });
              live.current.targetFrame = next;
              live.current.displayFrame = next;
            }}
          />

          {busy && (
            <div className="hand-counter" key={phase + hud.activeSlotIndex + hud.count}>
              {hud.count}
            </div>
          )}
          {!camera.ready && (
            <div className="camera-wait" role="status">
              {camera.error || 'Membuka kamera…'}
            </div>
          )}
        </div>

        <div className="hand-meter" aria-hidden="true">
          <i style={{ width: (busy || phase === 'slot-locked' ? 100 : hud.progress) + '%' }} />
        </div>

        <div className="hand-controls">
          <p role="status">
            {message ||
              camera.error ||
              (busy
                ? `${phase === 'slot' ? `Ambil Frame #${hud.activeSlotIndex + 1}` : phaseTitles[phase]} dalam ${hud.count} detik…`
                : helpText)}
          </p>

          {camera.ready && phase === 'compose' && (
            <div className="hand-toolbar">
              <div className="hand-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setMessage('');
                    live.current.anchor = null;
                    live.current.holdMs = 0;
                    live.current.manualHold = false;
                    setManual((v) => !v);
                  }}
                >
                  {manual ? 'Gunakan gestur tangan' : 'Gunakan kontrol sentuh'}
                </button>

                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    const m = live.current;
                    m.filterIdx = (m.filterIdx + 1) % HAND_FRAME_FILTERS.length;
                    m.anchor = null;
                    setToast(`Filter: ${HAND_FRAME_FILTERS[m.filterIdx].name}`);
                  }}
                >
                  Filter: {currentFilter.name}
                </button>

                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    const m = live.current;
                    m.chromeIdx = (m.chromeIdx + 1) % HAND_FRAME_CHROMES.length;
                    m.anchor = null;
                    setToast(`Bingkai: ${HAND_FRAME_CHROMES[m.chromeIdx].name}`);
                  }}
                >
                  Bingkai: {currentChrome.name}
                </button>

                {!manual && tracking.status === 'unavailable' && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setTrackingRetry((n) => n + 1)}
                  >
                    Ulangi pelacakan
                  </button>
                )}

                {hud.slotCount > 0 && (
                  <button
                    className="btn btn-primary-pop"
                    type="button"
                    onClick={startCaptureSequence}
                  >
                    Selesai &amp; Mulai Foto ({hud.slotCount} Frame)
                  </button>
                )}
              </div>

              {manual && (
                <div className="hand-actions hand-manual-row">
                  <label>
                    Ukuran
                    <input
                      aria-label="Ukuran frame"
                      type="range"
                      min="180"
                      max="900"
                      defaultValue={live.current.targetFrame.w}
                      onChange={(e) => {
                        const f = live.current.targetFrame;
                        const w = Number(e.target.value);
                        const next = fitFrame({ ...f, w, h: (f.h * w) / f.w });
                        live.current.targetFrame = next;
                        live.current.displayFrame = next;
                      }}
                    />
                  </label>
                  <label>
                    Rotasi
                    <input
                      aria-label="Rotasi frame"
                      type="range"
                      min="-30"
                      max="30"
                      defaultValue={0}
                      onChange={(e) => {
                        const rad = (Number(e.target.value) * Math.PI) / 180;
                        const next = fitFrame({ ...live.current.targetFrame, angle: rad });
                        live.current.targetFrame = next;
                        live.current.displayFrame = next;
                      }}
                    />
                  </label>
                  <button
                    className="btn btn-primary-pop"
                    type="button"
                    onClick={() => {
                      setMessage('');
                      lockCurrentSlot();
                    }}
                  >
                    Kunci Frame #{hud.slotCount + 1}
                  </button>
                </div>
              )}
            </div>
          )}

          {camera.ready && phase === 'slot-locked' && (
            <div className="hand-actions">
              <button
                className="btn btn-primary-pop"
                type="button"
                onClick={startCaptureSequence}
              >
                Mulai Foto ({hud.slotCount} Frame)
              </button>
              {hud.slotCount < MAX_SLOTS && (
                <button className="btn" type="button" onClick={addSecondSlot}>
                  + Tambah Frame ke-2
                </button>
              )}
              <button className="btn" type="button" onClick={removeLastSlotAndRecompose}>
                Ulangi Posisi Frame
              </button>
            </div>
          )}

          {(camera.error || message) && !busy && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                setMessage('');
                camera.retry();
              }}
            >
              Buka ulang kamera
            </button>
          )}

          {busy && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                if (retakeTarget) {
                  onBack();
                  return;
                }
                live.current.phase = 'slot-locked';
                setPhase('slot-locked');
                setMessage('Take dibatalkan. Kamu bisa atur ulang atau mulai lagi.');
              }}
            >
              Batalkan take
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
