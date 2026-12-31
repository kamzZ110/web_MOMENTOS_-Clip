import { ClassicProgress } from '../../components/StudioProgress';
import React, { useEffect, useRef, useState } from 'react';
import {
  CLASSIC_TEMPLATE_PRESETS,
  PHOTO_FILTER_PRESETS,
  getParticipantRoleLabel,
  type BoothMode,
  type CapturedFrame,
  type HandFrameChromeId,
  type HandFrameEditorLayoutId,
  type HandFrameFilterId,
  type HandFrameSessionData,
  type ParticipantRole,
  type PhotoFilterId,
  type PlacedSticker,
  type RoomCapacity,
  type ScreenId,
  type StickerCategory,
  type StickerItem,
  type TemplateLayoutId,
} from '@momentos/shared';
import {
  formatStripDateStamp,
  formatTicketSerialNumber,
  renderClassicCompositeDataUrl,
  renderHandFrameCompositeDataUrl,
  restyleHandFrameSlotUrl,
  triggerFileDownload,
} from '../../lib/mediaEngine';
import {
  HAND_FRAME_CHROMES,
  HAND_FRAME_FILTERS,
} from '../handframe/handFrameEffects';
import type { HandFrameRetakeTarget } from '../handframe/HandFrameStudio';
import {
  realtimeClient,
  type RealtimeClientState,
} from '../../lib/realtimeClient';

interface EditorScreenProps {
  lastPrintedPhotos?: React.MutableRefObject<string[]>;
  mode: BoothMode;
  roomCapacity?: RoomCapacity;
  takeCount: number;
  frames: CapturedFrame[];
  onRetakeFrame?: (frameId: number) => void;
  layout: TemplateLayoutId;
  onChangeLayout: (layout: TemplateLayoutId) => void;
  selectedFilter: PhotoFilterId;
  onChangeFilter: (filter: PhotoFilterId) => void;
  stripTint: string;
  onChangeStripTint: (color: string) => void;
  caption: string;
  onChangeCaption: (text: string) => void;
  showDateStamp: boolean;
  onChangeShowDateStamp: (show: boolean) => void;
  stickers: StickerItem[];
  placedStickers: PlacedSticker[];
  onAddPlacedSticker: (sticker: StickerItem) => string;
  onUpdatePlacedSticker: (
    instanceId: string,
    patch: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>
  ) => void;
  onRemovePlacedSticker: (instanceId: string) => void;
  onUndoByOwner: (owner: ParticipantRole) => void;
  realtimeState?: RealtimeClientState;
  handFrameSession?: HandFrameSessionData | null;
  onUpdateHandFrameSession?: (session: HandFrameSessionData) => void;
  onRetakeHandFrame?: (target: HandFrameRetakeTarget | null) => void;
  onNavigate: (screen: ScreenId) => void;
}

type CustomizeTabId = 'bg' | 'frame' | 'stickers' | 'caption' | 'filter';

const STRIP_COLORS = [
  { hex: '#FFFFFF', name: 'Putih' },
  { hex: '#FAF7F2', name: 'Cream' },
  { hex: '#FCEEF3', name: 'Berry' },
  { hex: '#EBF4FD', name: 'Sky' },
  { hex: '#ECF3ED', name: 'Sage' },
  { hex: '#FEF3C7', name: 'Butter' },
  { hex: '#EDE9FE', name: 'Lilac' },
  { hex: '#18181B', name: 'Charcoal' },
];

export const EditorScreen: React.FC<EditorScreenProps> = ({
  mode,
  roomCapacity: roomCapacityProp = 2,
  takeCount,
  frames,
  lastPrintedPhotos,
  onRetakeFrame,
  layout,
  onChangeLayout,
  selectedFilter,
  onChangeFilter,
  stripTint,
  onChangeStripTint,
  caption,
  onChangeCaption,
  showDateStamp,
  onChangeShowDateStamp,
  stickers,
  placedStickers,
  onAddPlacedSticker,
  onUpdatePlacedSticker,
  onRemovePlacedSticker,
  onUndoByOwner,
  realtimeState,
  handFrameSession,
  onUpdateHandFrameSession,
  onRetakeHandFrame,
  onNavigate,
}) => {
  const effectiveCapacity: RoomCapacity =
    mode === 'duo'
      ? (realtimeState?.snapshot?.maxParticipants ?? roomCapacityProp ?? 2)
      : 2;
  const isSquad = mode === 'duo' && effectiveCapacity === 4;

  const [photosAtEntry] = useState(() =>
    frames.slice(0, takeCount).flatMap((frame) =>
      mode === 'duo'
        ? [
            frame.imageDataUrl || '',
            frame.guestImageDataUrl ||
              frame.guest2ImageDataUrl ||
              frame.guest3ImageDataUrl ||
              '',
          ]
        : [frame.imageDataUrl || '']
    )
  );
  const [printing, setPrinting] = useState(() => photosAtEntry.every(Boolean) &&
    (photosAtEntry.length !== lastPrintedPhotos?.current.length || photosAtEntry.some((photo, i) => photo !== lastPrintedPhotos?.current[i])) &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (lastPrintedPhotos) lastPrintedPhotos.current = photosAtEntry;
  }, [lastPrintedPhotos, photosAtEntry]);

  const [activeTab, setActiveTab] = useState<CustomizeTabId>('stickers');
  const [stickerTab, setStickerTab] = useState<'all' | StickerCategory>('all');
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);
  const [showRetakePicker, setShowRetakePicker] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedSlotIdx, setSelectedSlotIdx] = useState(0);
  const [handPreviewUrl, setHandPreviewUrl] = useState('');
  const dateStampText = showDateStamp ? formatStripDateStamp(mode) : undefined;
  const normalizeRotation = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

  const isHandFrameOverlayMode = Boolean(
    handFrameSession && handFrameSession.editorLayout !== 'classic-strip'
  );

  useEffect(() => {
    if (!handFrameSession || handFrameSession.editorLayout === 'classic-strip') {
      setHandPreviewUrl('');
      return;
    }
    let active = true;
    void renderHandFrameCompositeDataUrl({
      session: handFrameSession,
      frames: frames.slice(0, takeCount),
      layout,
      stripTint,
      selectedFilter,
      caption,
      dateStampText,
      stickers: [],
      placedStickers: [],
      format: 'png',
    })
      .then((url) => {
        if (active) setHandPreviewUrl(url);
      })
      .catch(() => {
        // Keep previous preview on transient decode issue
      });
    return () => {
      active = false;
    };
  }, [handFrameSession, frames, takeCount, layout, stripTint, selectedFilter, caption, dateStampText]);

  const handleUpdateSlotStyle = async (
    slotIdx: number,
    patch: { filterId?: HandFrameFilterId; chromeId?: HandFrameChromeId }
  ) => {
    if (!handFrameSession || !onUpdateHandFrameSession) return;
    const slot = handFrameSession.slots[slotIdx];
    if (!slot) return;
    const nextFilter = patch.filterId ?? slot.filterId;
    const nextChrome = patch.chromeId ?? slot.chromeId;
    let nextStyled = slot.styledCropDataUrl;
    if (slot.rawCropDataUrl) {
      nextStyled = await restyleHandFrameSlotUrl(
        slot.rawCropDataUrl,
        slot.geometry.w,
        slot.geometry.h,
        nextFilter,
        nextChrome,
        slotIdx
      );
    }
    onUpdateHandFrameSession({
      ...handFrameSession,
      slots: handFrameSession.slots.map((s, i) =>
        i === slotIdx
          ? { ...s, filterId: nextFilter, chromeId: nextChrome, styledCropDataUrl: nextStyled }
          : s
      ),
    });
  };

  const stripRef = useRef<HTMLDivElement | null>(null);
  const suppressRotateClickRef = useRef(false);
  const [dragDraft, setDragDraft] = useState<{
    instanceId: string;
    patch: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>;
  } | null>(null);
  const dragDraftRef = useRef<{
    instanceId: string;
    patch: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>;
  } | null>(null);
  const dragStateRef = useRef<{
    mode: 'move' | 'resize' | 'rotate';
    instanceId: string;
    startX: number;
    startY: number;
    origXPct: number;
    origYPct: number;
    origScale: number;
    origRotation: number;
    cornerSignX?: 1 | -1;
    cornerSignY?: 1 | -1;
  } | null>(null);

  const visibleFrames = frames.slice(0, takeCount);
  const filteredStickers =
    stickerTab === 'all'
      ? stickers
      : stickers.filter((s) => (s.category ?? 'sticker') === stickerTab);

  const liveEditor = realtimeState?.snapshot?.editorState;
  const livePrompt = realtimeState?.snapshot?.retakePrompt;
  const isPaused = Boolean(liveEditor?.pausedByDisconnect);

  const activePreset =
    CLASSIC_TEMPLATE_PRESETS.find((t) => t.id === layout) ??
    CLASSIC_TEMPLATE_PRESETS[0];
  const activeFilter =
    PHOTO_FILTER_PRESETS.find((f) => f.id === selectedFilter) ??
    PHOTO_FILTER_PRESETS[0];

  const isFilm35mm = layout === 'film-35mm';
  const isTicket = layout === 'vintage-ticket';
  const isScrapbook = layout === 'editorial-scrapbook';
  const isPolaroid = layout === 'polaroid-duo';
  const isGridOrScrapbook = layout === 'grid-2x2' || isScrapbook;

  const effectiveBg = isFilm35mm
    ? '#181619'
    : isTicket && stripTint === '#FFFFFF'
    ? '#F4ECDD'
    : isScrapbook && stripTint === '#FFFFFF'
    ? '#FAF3EA'
    : stripTint;
  const isDarkPaper = effectiveBg === '#18181B' || isFilm35mm;

  const renderedPlacedStickers = dragDraft
    ? placedStickers.map((ps) =>
        ps.instanceId === dragDraft.instanceId ? { ...ps, ...dragDraft.patch } : ps
      )
    : placedStickers;

  const selectedPlaced = renderedPlacedStickers.find(
    (ps) => ps.instanceId === selectedStickerId
  );

  // Drag, Corner-Resize & Rotate handler over the photostrip canvas (Canva-style)
  useEffect(() => {
    const handlePointerMove = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      const box = stripRef.current;
      if (!drag || !box) return;

      let patch: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>> | null = null;
      if (drag.mode === 'move') {
        const rect = box.getBoundingClientRect();
        const dxPct = ((ev.clientX - drag.startX) / rect.width) * 100;
        const dyPct = ((ev.clientY - drag.startY) / rect.height) * 100;
        const nextX = Math.max(6, Math.min(94, Number((drag.origXPct + dxPct).toFixed(1))));
        const nextY = Math.max(5, Math.min(95, Number((drag.origYPct + dyPct).toFixed(1))));
        patch = { xPct: nextX, yPct: nextY };
      } else if (drag.mode === 'resize') {
        const dx = (ev.clientX - drag.startX) * (drag.cornerSignX ?? 1);
        const dy = (ev.clientY - drag.startY) * (drag.cornerSignY ?? 1);
        const deltaScale = (dx + dy) / 90;
        const nextScale = Math.max(
          0.5,
          Math.min(2.4, Number((drag.origScale + deltaScale).toFixed(2)))
        );
        patch = { scale: nextScale };
      } else if (drag.mode === 'rotate') {
        const dx = ev.clientX - drag.startX;
        const nextRot = Math.max(
          -180,
          Math.min(180, Math.round(drag.origRotation + dx * 1.2))
        );
        patch = { rotation: nextRot };
      }

      if (patch) {
        if (drag.mode === 'rotate') suppressRotateClickRef.current = true;
        const nextDraft = { instanceId: drag.instanceId, patch };
        dragDraftRef.current = nextDraft;
        setDragDraft(nextDraft);
      }
    };

    const handlePointerUp = () => {
      const committed = dragDraftRef.current;
      dragStateRef.current = null;
      dragDraftRef.current = null;
      setDragDraft(null);
      if (committed) {
        onUpdatePlacedSticker(committed.instanceId, committed.patch);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onUpdatePlacedSticker]);

  const handleQuickDownload = async () => {
    setIsSaving(true);
    setSavedNotice(false);
    setSaveError(null);
    setSelectedStickerId(null);
    try {
      const url = handFrameSession
        ? await renderHandFrameCompositeDataUrl({
            session: handFrameSession,
            frames: visibleFrames,
            layout,
            stripTint,
            selectedFilter,
            caption,
            dateStampText,
            stickers,
            placedStickers,
            format: 'png',
          })
        : await renderClassicCompositeDataUrl({
            mode,
            roomCapacity: effectiveCapacity,
            frames: visibleFrames,
            layout,
            stripTint,
            selectedFilter,
            caption,
            dateStampText,
            stickers,
            placedStickers,
            format: 'png',
          });
      if (!url) throw new Error('Render hasil gagal.');
      triggerFileDownload(
        url,
        handFrameSession
          ? `momentos-handframe-${handFrameSession.editorLayout}.png`
          : `momentos-${isSquad ? 'squad' : mode}-${layout}.png`
      );
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    } catch {
      setSaveError('Gagal menyimpan PNG. Coba lagi atau buka menu Export.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="page-stack" style={{ maxWidth: 1080, margin: '0 auto' }}>
      <section>
        <ClassicProgress current="editor" onSelect={onNavigate} />

        <div className="page-intro" style={{ marginBottom: 22 }}>
          <span className="eyebrow-text">Langkah 04 · Foto Siap &amp; Customize</span>
          <h1 className="heading-h1" style={{ marginBottom: 8 }}>
            Hasil <span className="font-upright-serif">sempurna!</span>
          </h1>
          <p className="text-muted">
            Klik stiker lalu geser, ubah ukuran, atau putar langsung di atas foto ala Canva.
          </p>
        </div>

        {/* Duo Disconnect Safe Pause Banner */}
        {mode === 'duo' && isPaused && (
          <div
            className="clean-card card-tone-cream"
            style={{
              borderColor: '#C93B6B',
              marginBottom: 20,
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <strong>⏸️ Editor Dijeda Sementara — Menunggu Peserta Rejoin</strong>
              <p className="text-muted" style={{ fontSize: '0.86rem' }}>
                Kanvas dijeda hingga koneksi temanmu pulih kembali.
              </p>
            </div>
            {realtimeState?.transport !== 'websocket' && (
              <button
                type="button"
                className="btn btn-secondary-pop"
                onClick={() => realtimeClient.retryWebSocketConnection()}
              >
                Sambungkan Ulang
              </button>
            )}
          </div>
        )}

        {/* Duo Live Guest Retake Approval Banner */}
        {mode === 'duo' && realtimeState?.role === 'host' && livePrompt && livePrompt.status === 'pending' && (
          <div
            className="clean-card card-tone-cream"
            style={{
              borderColor: '#C93B6B',
              marginBottom: 20,
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <strong>
                🙋 {getParticipantRoleLabel(livePrompt.requestedBy, effectiveCapacity)} meminta Retake Pose #{livePrompt.frameId}
              </strong>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.82rem' }}
                onClick={() => {
                  realtimeClient.decideRetake(livePrompt.requestId, true);
                  onRetakeFrame?.(livePrompt.frameId);
                }}
              >
                Setujui Retake
              </button>
              <button
                type="button"
                className="btn btn-lift"
                style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.82rem' }}
                onClick={() => realtimeClient.decideRetake(livePrompt.requestId, false)}
              >
                Tolak
              </button>
            </div>
          </div>
        )}

        {/* Two-Column Result + Tabbed Customize Workspace */}
        <div className="editor-workspace-grid">
          {/* LEFT: Printed Photo Slot + Fixed-Proportion Interactive Strip + Actions */}
          <div
            className="clean-card surface-light"
            style={{
              background: '#FFFFFF',
              padding: 24,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 16,
            }}
          >
            <div className="editor-printer" data-feeding={printing} style={{ maxWidth: isGridOrScrapbook ? 386 : 308 }} aria-hidden="true">
              <div className="printer-led" /><div className="printer-mouth" />
            </div>
            <div className="paper-feed" data-feeding={printing}>
            {/* Interactive Strip Canvas with Fixed Aspect Ratio Photo Slots */}
            <div
              ref={stripRef}
              className="editor-paper"
              onAnimationEnd={event => { if (event.target === event.currentTarget) setPrinting(false); }}
              onClick={() => setSelectedStickerId(null)}
              style={{
                position: 'relative',
                zIndex: 2,
                width: isHandFrameOverlayMode
                  ? handFrameSession?.editorLayout === 'hand-overlay'
                    ? 440
                    : 360
                  : isGridOrScrapbook
                  ? 356
                  : 276,
                maxWidth: '100%',
                background: effectiveBg,
                backgroundImage: !isHandFrameOverlayMode && isScrapbook
                  ? 'radial-gradient(#d8c8b6 1px, transparent 1px)'
                  : undefined,
                backgroundSize: !isHandFrameOverlayMode && isScrapbook ? '16px 16px' : undefined,
                color: isDarkPaper ? '#FAF3EA' : '#18181B',
                border: !isHandFrameOverlayMode && isFilm35mm ? '2px solid #322E34' : '2px solid #18181B',
                borderRadius: !isHandFrameOverlayMode && isTicket ? 12 : !isHandFrameOverlayMode && isFilm35mm ? 8 : 12,
                padding: isHandFrameOverlayMode
                  ? '0'
                  : isFilm35mm
                  ? '14px 24px 16px'
                  : isPolaroid
                  ? '14px 14px 20px'
                  : '14px 14px 18px',
                overflow: isHandFrameOverlayMode ? 'hidden' : undefined,
                boxShadow: '6px 6px 0px #18181B',
                transition: 'background 0.2s ease',
                userSelect: 'none',
                touchAction: 'none',
              }}
            >
              {isHandFrameOverlayMode ? (
                handPreviewUrl ? (
                  <img
                    src={handPreviewUrl}
                    alt="Pratinjau Template Frame Tangan"
                    draggable={false}
                    style={{ width: '100%', height: 'auto', display: 'block' }}
                  />
                ) : (
                  <div style={{ padding: 48, textAlign: 'center', fontWeight: 700 }}>
                    Menyiapkan pratinjau Frame Tangan…
                  </div>
                )
              ) : (
                <>
              {/* 35mm Film Sprocket Holes */}
              {isFilm35mm && (
                <>
                  <div
                    style={{
                      position: 'absolute',
                      top: 14,
                      bottom: 14,
                      left: 6,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      pointerEvents: 'none',
                    }}
                  >
                    {Array.from({ length: 12 }).map((_, i) => (
                      <span
                        key={i}
                        style={{
                          width: 9,
                          height: 14,
                          borderRadius: 2,
                          background: '#FFFFFF',
                          display: 'block',
                        }}
                      />
                    ))}
                  </div>
                  <div
                    style={{
                      position: 'absolute',
                      top: 14,
                      bottom: 14,
                      right: 6,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      pointerEvents: 'none',
                    }}
                  >
                    {Array.from({ length: 12 }).map((_, i) => (
                      <span
                        key={i}
                        style={{
                          width: 9,
                          height: 14,
                          borderRadius: 2,
                          background: '#FFFFFF',
                          display: 'block',
                        }}
                      />
                    ))}
                  </div>
                </>
              )}

              {isTicket && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    letterSpacing: '0.08em',
                    color: '#9E325F',
                    borderBottom: '1.5px dashed rgba(158,50,95,0.4)',
                    paddingBottom: 6,
                    marginBottom: 10,
                  }}
                >
                  <span>ADMIT ONE • STUDIO</span>
                  <span>{formatTicketSerialNumber()}</span>
                </div>
              )}

              {isFilm35mm && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontFamily: 'monospace',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    color: '#E09F5A',
                    marginBottom: 8,
                  }}
                >
                  <span>MOMENTOS GC 400</span>
                  <span>SAFETY FILM</span>
                </div>
              )}

              {isScrapbook && (
                <div style={{ textAlign: 'center', marginBottom: 10 }}>
                  <div
                    className="scrapbook-title"
                    style={{ fontSize: '1.1rem', color: '#2A1F1D' }}
                  >
                    Little Moments Journal
                  </div>
                </div>
              )}

              {/* Full-Bleed Clean Photos Grid (Zero labels/text inside photo slots!) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: isGridOrScrapbook ? '1fr 1fr' : '1fr',
                  gap: isScrapbook ? 12 : isPolaroid ? 12 : 9,
                }}
              >
                {visibleFrames.map((fr, idx) => (
                  <div
                    key={fr.id}
                    style={{
                      position: 'relative',
                      background: isScrapbook || isPolaroid ? '#FFFFFF' : fr.accentBg,
                      border: isFilm35mm
                        ? '1.5px solid rgba(224,159,90,0.45)'
                        : isScrapbook
                        ? '1px solid #DFD3C3'
                        : '1.5px solid #18181B',
                      borderRadius: isScrapbook ? 4 : isPolaroid ? 6 : 4,
                      padding: isScrapbook
                        ? '6px 6px 14px'
                        : isPolaroid
                        ? '6px 6px 14px'
                        : 0,
                      transform: isScrapbook
                        ? `rotate(${idx % 2 === 0 ? '-2deg' : '2deg'})`
                        : undefined,
                      overflow: 'hidden',
                    }}
                  >
                    {/* Fixed Aspect Ratio Photo Aperture (Duo 3:2 split, Squad 4:3 grid, Solo 4:3) */}
                    <div
                      style={{
                        width: '100%',
                        aspectRatio: mode === 'duo' && !isSquad ? '3 / 2' : '4 / 3',
                        overflow: 'hidden',
                        background: fr.accentBg,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        filter: activeFilter.cssFilter,
                        transition: 'filter 0.25s ease',
                      }}
                    >
                      {isSquad ? (
                        (() => {
                          const realSquadUrls = [
                            fr.imageDataUrl,
                            fr.guestImageDataUrl,
                            fr.guest2ImageDataUrl,
                            fr.guest3ImageDataUrl,
                          ].filter((u): u is string => Boolean(u));

                          if (realSquadUrls.length === 2) {
                            return (
                              <div style={{ display: 'flex', width: '100%', height: '100%' }}>
                                <img
                                  src={realSquadUrls[0]}
                                  alt={`Squad 1 Pose ${idx + 1}`}
                                  draggable={false}
                                  style={{ width: '50%', height: '100%', objectFit: 'cover', display: 'block' }}
                                />
                                <img
                                  src={realSquadUrls[1]}
                                  alt={`Squad 2 Pose ${idx + 1}`}
                                  draggable={false}
                                  style={{
                                    width: '50%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block',
                                    borderLeft: '2px solid rgba(255,255,255,0.88)',
                                  }}
                                />
                              </div>
                            );
                          }

                          if (realSquadUrls.length === 3) {
                            return (
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: '1fr 1fr',
                                  gridTemplateRows: '1fr 1fr',
                                  width: '100%',
                                  height: '100%',
                                  background: isDarkPaper ? '#27272A' : '#EFE9DF',
                                }}
                              >
                                <img
                                  src={realSquadUrls[0]}
                                  alt={`Squad 1 Pose ${idx + 1}`}
                                  draggable={false}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                />
                                <img
                                  src={realSquadUrls[1]}
                                  alt={`Squad 2 Pose ${idx + 1}`}
                                  draggable={false}
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block',
                                    borderLeft: '2px solid rgba(255,255,255,0.88)',
                                  }}
                                />
                                <div
                                  style={{
                                    gridColumn: '1 / -1',
                                    display: 'flex',
                                    justifyContent: 'center',
                                    width: '100%',
                                    height: '100%',
                                    borderTop: '2px solid rgba(255,255,255,0.88)',
                                  }}
                                >
                                  <img
                                    src={realSquadUrls[2]}
                                    alt={`Squad 3 Pose ${idx + 1}`}
                                    draggable={false}
                                    style={{
                                      width: '50%',
                                      height: '100%',
                                      objectFit: 'cover',
                                      display: 'block',
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          }

                          const slots = [
                            { url: fr.imageDataUrl, emoji: fr.hostPose, bg: fr.accentBg },
                            { url: fr.guestImageDataUrl, emoji: fr.guestPose, bg: '#EFE9DF' },
                            { url: fr.guest2ImageDataUrl, emoji: '🥳✨', bg: '#EAE4DA' },
                            { url: fr.guest3ImageDataUrl, emoji: '😎🫶', bg: '#FAF7F2' },
                          ];

                          return (
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gridTemplateRows: '1fr 1fr',
                                width: '100%',
                                height: '100%',
                              }}
                            >
                              {slots.map((slot, sIdx) => (
                                <div
                                  key={sIdx}
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    overflow: 'hidden',
                                    background: slot.bg,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderLeft: sIdx % 2 === 1 ? '2px solid rgba(255,255,255,0.88)' : undefined,
                                    borderTop: sIdx >= 2 ? '2px solid rgba(255,255,255,0.88)' : undefined,
                                  }}
                                >
                                  {slot.url ? (
                                    <img
                                      src={slot.url}
                                      alt={`Squad ${sIdx + 1} Pose ${idx + 1}`}
                                      draggable={false}
                                      style={{
                                        width: '100%',
                                        height: '100%',
                                        objectFit: 'cover',
                                        display: 'block',
                                      }}
                                    />
                                  ) : (
                                    <span style={{ fontSize: '1.35rem' }}>{slot.emoji}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })()
                      ) : mode === 'duo' ? (
                        (() => {
                          const partnerUrl =
                            fr.guestImageDataUrl ?? fr.guest2ImageDataUrl ?? fr.guest3ImageDataUrl;
                          return (
                            <div style={{ display: 'flex', width: '100%', height: '100%' }}>
                              <div
                                style={{
                                  width: '50%',
                                  height: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  overflow: 'hidden',
                                  background: fr.accentBg,
                                }}
                              >
                                {fr.imageDataUrl ? (
                                  <img
                                    src={fr.imageDataUrl}
                                    alt={`Host ${idx + 1}`}
                                    draggable={false}
                                    style={{
                                      width: '100%',
                                      height: '100%',
                                      objectFit: 'cover',
                                      display: 'block',
                                    }}
                                  />
                                ) : (
                                  <span style={{ fontSize: '1.8rem' }}>{fr.hostPose}</span>
                                )}
                              </div>
                              <div
                                style={{
                                  width: '50%',
                                  height: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  overflow: 'hidden',
                                  background: '#EFE9DF',
                                  borderLeft: '2px solid rgba(255,255,255,0.85)',
                                }}
                              >
                                {partnerUrl ? (
                                  <img
                                    src={partnerUrl}
                                    alt={`Guest ${idx + 1}`}
                                    draggable={false}
                                    style={{
                                      width: '100%',
                                      height: '100%',
                                      objectFit: 'cover',
                                      display: 'block',
                                    }}
                                  />
                                ) : (
                                  <span style={{ fontSize: '1.8rem' }}>{fr.guestPose}</span>
                                )}
                              </div>
                            </div>
                          );
                        })()
                      ) : fr.imageDataUrl ? (
                        <img
                          src={fr.imageDataUrl}
                          alt={`Pose ${idx + 1}`}
                          draggable={false}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            display: 'block',
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: '2.1rem' }}>{fr.hostPose}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Clean Footer */}
              <div
                style={{
                  marginTop: 12,
                  paddingTop: 8,
                  borderTop: isTicket ? '2px dashed #7A6554' : 'none',
                  textAlign: 'center',
                }}
              >
                <div
                  style={{
                    fontFamily: isFilm35mm
                      ? 'monospace'
                      : 'var(--primitive-font-heading)',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    color: isFilm35mm
                      ? '#E09F5A'
                      : isDarkPaper
                      ? '#FFFFFF'
                      : '#18181B',
                  }}
                >
                  {caption || `MOMENTOS • ${new Date().getFullYear()}`}
                </div>
                {dateStampText && (
                  <div
                    style={{
                      fontSize: '0.66rem',
                      opacity: 0.72,
                      marginTop: 2,
                      color: isDarkPaper ? '#E5E7EB' : '#52525B',
                    }}
                  >
                    {dateStampText}
                  </div>
                )}
              </div>
                </>
              )}

              {/* FREEFORM CANVA-STYLE PLACED STICKERS OVERLAY */}
              {renderedPlacedStickers.map((ps) => {
                const isSelected = ps.instanceId === selectedStickerId;
                const isTapeOrStamp = ps.category === 'tape' || ps.category === 'stamp';
                const invScale = Number((1 / Math.max(0.5, ps.scale)).toFixed(3));
                return (
                  <div
                    key={ps.instanceId}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedStickerId(ps.instanceId);
                      setActiveTab('stickers');
                    }}
                    onPointerDown={(ev) => {
                      if (isPaused) return;
                      ev.stopPropagation();
                      try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
                      setSelectedStickerId(ps.instanceId);
                      setActiveTab('stickers');
                      dragStateRef.current = {
                        mode: 'move',
                        instanceId: ps.instanceId,
                        startX: ev.clientX,
                        startY: ev.clientY,
                        origXPct: ps.xPct,
                        origYPct: ps.yPct,
                        origScale: ps.scale,
                        origRotation: ps.rotation,
                      };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${ps.xPct}%`,
                      top: `${ps.yPct}%`,
                      transform: `translate(-50%, -50%) rotate(${ps.rotation}deg) scale(${ps.scale})`,
                      zIndex: isSelected ? 40 : 25,
                      cursor: isPaused ? 'not-allowed' : 'grab',
                      touchAction: 'none',
                      userSelect: 'none',
                      padding: isSelected ? '6px 8px' : 2,
                      border: isSelected ? '1.5px dashed #BC4374' : '1.5px solid transparent',
                      borderRadius: 8,
                      background: isSelected ? 'rgba(255,255,255,0.24)' : 'transparent',
                    }}
                    title="Geser untuk memindahkan, atau tarik sudut untuk mengubah ukuran"
                  >
                    {isTapeOrStamp ? (
                      <span
                        style={{
                          display: 'inline-block',
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          fontFamily: ps.category === 'stamp' ? 'monospace' : undefined,
                          padding: '3px 9px',
                          borderRadius: ps.category === 'tape' ? 3 : 6,
                          background:
                            ps.category === 'tape'
                              ? 'rgba(232, 156, 182, 0.9)'
                              : '#FFFDF9',
                          color: ps.category === 'stamp' ? '#BC4374' : '#18181B',
                          border:
                            ps.category === 'stamp'
                              ? '1.5px dashed #BC4374'
                              : '1px solid rgba(24,24,27,0.35)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ps.emoji} {ps.badgeText ?? ps.label}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '2.1rem',
                          lineHeight: 1,
                          display: 'block',
                          filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.25))',
                        }}
                      >
                        {ps.emoji}
                      </span>
                    )}

                    {/* Canva-Style Interactive Corner Handles (Delete, Rotate, & Drag Corner Resize) */}
                    {isSelected && !isPaused && (
                      <>
                        {/* Top-Right: Delete Button (×) */}
                        <button
                          type="button"
                          onPointerDown={(ev) => ev.stopPropagation()}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onRemovePlacedSticker(ps.instanceId);
                            setSelectedStickerId(null);
                          }}
                          style={{
                            position: 'absolute',
                            top: -14,
                            right: -14,
                            width: 28,
                            height: 28,
                            transform: `scale(${invScale})`,
                            borderRadius: '50%',
                            border: '1.5px solid #18181B',
                            background: '#BC4374',
                            color: '#FFFFFF',
                            fontSize: '0.8rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            touchAction: 'none',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                          }}
                          aria-label="Hapus stiker"
                          title="Hapus stiker (×)"
                        >
                          ×
                        </button>

                        {/* Top-Left: Quick Rotate / Drag Rotate Handle (↻) */}
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            if (suppressRotateClickRef.current) {
                              suppressRotateClickRef.current = false;
                              return;
                            }
                            onUpdatePlacedSticker(ps.instanceId, {
                              rotation: normalizeRotation(ps.rotation + 15),
                            });
                          }}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
                            suppressRotateClickRef.current = false;
                            dragStateRef.current = {
                              mode: 'rotate',
                              instanceId: ps.instanceId,
                              startX: ev.clientX,
                              startY: ev.clientY,
                              origXPct: ps.xPct,
                              origYPct: ps.yPct,
                              origScale: ps.scale,
                              origRotation: ps.rotation,
                            };
                          }}
                          style={{
                            position: 'absolute',
                            top: -14,
                            left: -14,
                            width: 28,
                            height: 28,
                            transform: `scale(${invScale})`,
                            borderRadius: '50%',
                            border: '1.5px solid #18181B',
                            background: '#FFFFFF',
                            color: '#18181B',
                            fontSize: '0.78rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'ew-resize',
                            touchAction: 'none',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.18)',
                          }}
                          aria-label="Putar stiker"
                          title="Klik atau geser untuk memutar stiker"
                        >
                          ↻
                        </button>

                        {/* Bottom-Right: Primary Drag Corner Resize Handle (↘) */}
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label="Tarik sudut kanan bawah untuk mengubah ukuran stiker"
                          title="Tarik sudut untuk memperbesar / memperkecil (Resize)"
                          onClick={(ev) => ev.stopPropagation()}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
                            dragStateRef.current = {
                              mode: 'resize',
                              instanceId: ps.instanceId,
                              startX: ev.clientX,
                              startY: ev.clientY,
                              origXPct: ps.xPct,
                              origYPct: ps.yPct,
                              origScale: ps.scale,
                              origRotation: ps.rotation,
                              cornerSignX: 1,
                              cornerSignY: 1,
                            };
                          }}
                          style={{
                            position: 'absolute',
                            bottom: -14,
                            right: -14,
                            width: 28,
                            height: 28,
                            transform: `scale(${invScale})`,
                            borderRadius: 6,
                            border: '2px solid #18181B',
                            background: '#FFFFFF',
                            color: '#BC4374',
                            fontSize: '0.78rem',
                            fontWeight: 900,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'nwse-resize',
                            touchAction: 'none',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.22)',
                          }}
                        >
                          ↘
                        </div>

                        {/* Bottom-Left: Secondary Drag Corner Resize Handle (↙) */}
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label="Tarik sudut kiri bawah untuk mengubah ukuran stiker"
                          title="Tarik sudut untuk memperbesar / memperkecil (Resize)"
                          onClick={(ev) => ev.stopPropagation()}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
                            dragStateRef.current = {
                              mode: 'resize',
                              instanceId: ps.instanceId,
                              startX: ev.clientX,
                              startY: ev.clientY,
                              origXPct: ps.xPct,
                              origYPct: ps.yPct,
                              origScale: ps.scale,
                              origRotation: ps.rotation,
                              cornerSignX: -1,
                              cornerSignY: 1,
                            };
                          }}
                          style={{
                            position: 'absolute',
                            bottom: -13,
                            left: -13,
                            width: 26,
                            height: 26,
                            transform: `scale(${invScale})`,
                            borderRadius: 6,
                            border: '2px solid #BC4374',
                            background: '#FFFFFF',
                            cursor: 'nesw-resize',
                            touchAction: 'none',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                          }}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            </div>

            {/* Selected Sticker Quick Canva Bar directly beneath strip */}
            {selectedPlaced && !isPaused && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  padding: '6px 12px',
                  borderRadius: 999,
                  background: '#FAF7F2',
                  border: '1.5px solid #18181B',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  color: '#18181B',
                }}
              >
                <span>{selectedPlaced.emoji} Edit Stiker:</span>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 44, padding: '4px 12px', fontSize: '0.76rem' }}
                  onClick={() =>
                    onUpdatePlacedSticker(selectedPlaced.instanceId, {
                      scale: Math.max(0.5, Number((selectedPlaced.scale - 0.15).toFixed(2))),
                    })
                  }
                >
                  − Perkecil
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 44, padding: '4px 12px', fontSize: '0.76rem' }}
                  onClick={() =>
                    onUpdatePlacedSticker(selectedPlaced.instanceId, {
                      scale: Math.min(2.4, Number((selectedPlaced.scale + 0.15).toFixed(2))),
                    })
                  }
                >
                  + Perbesar
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 44, padding: '4px 12px', fontSize: '0.76rem' }}
                  onClick={() =>
                    onUpdatePlacedSticker(selectedPlaced.instanceId, {
                      rotation: normalizeRotation(selectedPlaced.rotation - 15),
                    })
                  }
                >
                  ↺ Putar
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 44, padding: '4px 12px', fontSize: '0.76rem' }}
                  onClick={() =>
                    onUpdatePlacedSticker(selectedPlaced.instanceId, {
                      rotation: normalizeRotation(selectedPlaced.rotation + 15),
                    })
                  }
                >
                  ↻ Putar
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{
                    minHeight: 26,
                    padding: '2px 8px',
                    fontSize: '0.74rem',
                    color: '#BC4374',
                  }}
                  onClick={() => {
                    onRemovePlacedSticker(selectedPlaced.instanceId);
                    setSelectedStickerId(null);
                  }}
                >
                  🗑️ Hapus
                </button>
              </div>
            )}

            {/* Primary Result Action Buttons */}
            <div
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                justifyContent: 'center',
                width: '100%',
              }}
            >
              <button
                type="button"
                className="btn btn-lift"
                style={{ minHeight: 42, padding: '6px 14px', fontSize: '0.84rem' }}
                onClick={() => setShowRetakePicker((v) => !v)}
              >
                🔄 Ulang foto
              </button>

              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ minHeight: 42, padding: '6px 18px', fontSize: '0.86rem' }}
                disabled={isSaving}
                onClick={() => void handleQuickDownload()}
              >
                {isSaving ? '⏳ Menyimpan...' : '💾 Simpan (.PNG)'}
              </button>

              <button
                type="button"
                className="btn btn-secondary-pop"
                style={{ minHeight: 42, padding: '6px 16px', fontSize: '0.84rem' }}
                onClick={() => onNavigate('export')}
              >
                ⚙️ Export / JPG
              </button>
            </div>

            {savedNotice && (
              <div
                style={{
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#166534',
                }}
              >
                ✅ Foto berhasil diunduh ke perangkatmu!
              </div>
            )}
            {saveError && (
              <div role="alert" style={{ fontSize: '0.8rem', fontWeight: 700, color: '#DC2626' }}>
                ⚠️ {saveError}
              </div>
            )}

            {showRetakePicker && (
              <div
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: '#FAF7F2',
                  border: '1.5px solid #18181B',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    color: '#18181B',
                  }}
                >
                  <span>{handFrameSession ? 'Pilih bagian yang ingin diulang.' : 'Pilih pose yang ingin diulang.'}</span>
                  <button
                    type="button"
                    className="btn"
                    style={{ minHeight: 28, padding: '2px 10px', fontSize: '0.74rem' }}
                    onClick={() => (handFrameSession ? onRetakeHandFrame?.(null) : onNavigate('camera'))}
                  >
                    {handFrameSession ? '✋ Atur Ulang Frame Tangan' : '📷 Buka Kamera Ulang'}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {handFrameSession ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-lift"
                        style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                        onClick={() => onRetakeHandFrame?.({ kind: 'main' })}
                      >
                        🔄 Ulang Foto Utama
                      </button>
                      {handFrameSession.slots.map((slot, idx) => (
                        <button
                          key={slot.id}
                          type="button"
                          className="btn btn-lift"
                          style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                          onClick={() => onRetakeHandFrame?.({ kind: 'slot', slotIndex: idx })}
                        >
                          🔄 Ulang Frame #{idx + 1}
                        </button>
                      ))}
                    </>
                  ) : (
                    visibleFrames.map((fr) => (
                      <button
                        key={fr.id}
                        type="button"
                        className="btn btn-lift"
                        style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                        disabled={fr.retakeCount >= 3}
                        onClick={() => {
                          onRetakeFrame?.(fr.id);
                        }}
                      >
                        🔄 Ulang {fr.label} · {3 - fr.retakeCount} sisa
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Tabbed Customize Session Panel */}
          <div
            className="clean-card surface-light"
            style={{
              background: '#FFFFFF',
              padding: 22,
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <div>
                <h2 className="heading-h2" style={{ color: '#18181B' }}>
                  Customize Frame
                </h2>
                <div style={{ fontSize: '0.76rem', color: '#52525B' }}>
                  {mode === 'duo'
                    ? `Kolaborasi Sinkron v${liveEditor?.editorVersion ?? 1} · Aktor: ${
                        liveEditor?.lastActor?.toUpperCase() ?? 'HOST'
                      }`
                    : 'Pilih satu tab pengaturan di bawah ini.'}
                </div>
              </div>
            </div>

            {/* 5 Clean Tabs */}
            <div
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                paddingBottom: 12,
                borderBottom: '1.5px solid rgba(24,24,27,0.12)',
              }}
            >
              {(
                [
                  { id: 'bg', label: '🎨 Warna' },
                  { id: 'frame', label: '🖼️ Frame' },
                  { id: 'stickers', label: '✨ Stiker' },
                  { id: 'caption', label: '✍️ Caption' },
                  { id: 'filter', label: '🎞️ Filter' },
                ] as Array<{ id: CustomizeTabId; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`btn ${activeTab === t.id ? 'active-pill' : ''}`}
                  style={{
                    minHeight: 36,
                    padding: '4px 12px',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                  }}
                  onClick={() => setActiveTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* TAB 1: WARNA KERTAS / BG */}
            {activeTab === 'bg' && (
              <div>
                <div
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    color: '#18181B',
                    marginBottom: 12,
                  }}
                >
                  WARNA KERTAS FRAME
                </div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {STRIP_COLORS.map((sw) => {
                    const active = stripTint === sw.hex;
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        disabled={isPaused}
                        onClick={() => onChangeStripTint(sw.hex)}
                        title={sw.name}
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: '50%',
                          background: sw.hex,
                          border: active
                            ? '3px solid #BC4374'
                            : '1.5px solid #18181B',
                          boxShadow: active ? '0 0 0 3px rgba(201, 59, 107, 0.22)' : 'none',
                          cursor: 'pointer',
                          color: sw.hex === '#18181B' ? '#FFFFFF' : '#18181B',
                          fontWeight: 800,
                          fontSize: '0.82rem',
                        }}
                      >
                        {active ? '✓' : ''}
                      </button>
                    );
                  })}
                </div>
                <p style={{ fontSize: '0.78rem', color: '#52525B', marginTop: 12 }}>
                  Tips: Frame 35mm Film selalu memakai rol hitam film autentik.
                </p>
              </div>
            )}

            {/* TAB 2: PILIH FRAME PRESET */}
            {activeTab === 'frame' && (
              <div>
                {handFrameSession && onUpdateHandFrameSession && (
                  <div style={{ marginBottom: 16 }}>
                    <div
                      style={{
                        fontSize: '0.82rem',
                        fontWeight: 800,
                        color: '#18181B',
                        marginBottom: 8,
                      }}
                    >
                      TEMPLATE KHUSUS FRAME TANGAN
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {(
                        [
                          { id: 'hand-overlay', label: '✋ Kolase Gestur (Overlay)' },
                          { id: 'hand-card', label: '🪪 Kartu Berbingkai' },
                          { id: 'classic-strip', label: '🎞️ Strip Classic' },
                        ] as Array<{ id: HandFrameEditorLayoutId; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`btn btn-lift ${
                            handFrameSession.editorLayout === opt.id ? 'active-pill' : ''
                          }`}
                          style={{ minHeight: 40, padding: '6px 12px', fontSize: '0.78rem' }}
                          onClick={() =>
                            onUpdateHandFrameSession({
                              ...handFrameSession,
                              editorLayout: opt.id,
                            })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(!handFrameSession || handFrameSession.editorLayout === 'classic-strip') && (
                  <>
                <div
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    color: '#18181B',
                    marginBottom: 12,
                  }}
                >
                  GAYA TEMPLATE FRAME ({activePreset.name})
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {CLASSIC_TEMPLATE_PRESETS.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={isPaused}
                      className={`btn btn-lift ${layout === tpl.id ? 'active-pill' : ''}`}
                      style={{
                        minHeight: 46,
                        padding: '8px 12px',
                        fontSize: '0.8rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        textAlign: 'left',
                      }}
                      onClick={() => onChangeLayout(tpl.id)}
                    >
                      <span>{tpl.name}</span>
                      {tpl.isNew && (
                        <span
                          style={{
                            fontSize: '0.62rem',
                            fontWeight: 800,
                            padding: '2px 6px',
                            borderRadius: 999,
                            background: layout === tpl.id ? '#FFFFFF' : '#BC4374',
                            color: layout === tpl.id ? '#BC4374' : '#FFFFFF',
                          }}
                        >
                          BARU
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '0.78rem', color: '#52525B', marginTop: 10 }}>
                  {activePreset.description}
                </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 3: CANVA-STYLE INTERACTIVE STIKER & PERSONAL UNDO */}
            {activeTab === 'stickers' && (
              <div>
                <div
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    color: '#18181B',
                    marginBottom: 4,
                  }}
                >
                  TAMBAH &amp; EDIT STIKER ALA CANVA
                </div>
                <p style={{ fontSize: '0.76rem', color: '#52525B', marginBottom: 10 }}>
                  Klik item di bawah untuk menempelkannya ke foto, lalu geser/besar-kecilkan/putar langsung di photostrip.
                </p>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'sticker', label: 'Stiker' },
                      { id: 'emoticon', label: 'Emotikon' },
                      { id: 'stamp', label: 'Stempel' },
                      { id: 'tape', label: 'Washi Tape' },
                    ] as Array<{ id: 'all' | StickerCategory; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`btn ${stickerTab === tab.id ? 'active-pill' : ''}`}
                      style={{ minHeight: 30, padding: '2px 10px', fontSize: '0.74rem' }}
                      onClick={() => setStickerTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                  {filteredStickers.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={isPaused}
                      className="btn btn-lift"
                      style={{ minHeight: 36, padding: '4px 11px', fontSize: '0.78rem' }}
                      onClick={() => {
                        const createdId = onAddPlacedSticker(st);
                        setSelectedStickerId(createdId);
                      }}
                    >
                      + {st.emoji} {st.label}
                    </button>
                  ))}
                </div>

                {/* Selected Sticker Slider Controls (Canva Inspector) */}
                {selectedPlaced && (
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: '#FAF7F2',
                      border: '1.5px solid #18181B',
                      marginBottom: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '0.76rem',
                        fontWeight: 800,
                      }}
                    >
                      <span>
                        Terpilih: {selectedPlaced.emoji} {selectedPlaced.label}
                      </span>
                      <button
                        type="button"
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#BC4374',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                        onClick={() => {
                          onRemovePlacedSticker(selectedPlaced.instanceId);
                          setSelectedStickerId(null);
                        }}
                      >
                        Hapus ×
                      </button>
                    </div>
                    {(['xPct', 'yPct'] as const).map((axis) => (
                      <label key={axis}>Geser {axis === 'xPct' ? 'horizontal' : 'vertikal'}
                        <input type="range" min={0} max={100} disabled={isPaused} value={selectedPlaced[axis]}
                          onChange={(event) => onUpdatePlacedSticker(selectedPlaced.instanceId, { [axis]: Number(event.target.value) })} />
                      </label>
                    ))}
                    <label style={{ fontSize: '0.74rem', fontWeight: 700 }}>
                      Ukuran ({Math.round(selectedPlaced.scale * 100)}%)
                      <input
                        type="range"
                        min={0.5}
                        max={2.4}
                        step={0.05}
                        value={selectedPlaced.scale}
                        onChange={(e) =>
                          onUpdatePlacedSticker(selectedPlaced.instanceId, {
                            scale: Number(e.target.value),
                          })
                        }
                        style={{ width: '100%', accentColor: '#BC4374' }}
                      />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700 }}>
                      Rotasi ({selectedPlaced.rotation}°)
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={selectedPlaced.rotation}
                        onChange={(e) =>
                          onUpdatePlacedSticker(selectedPlaced.instanceId, {
                            rotation: Number(e.target.value),
                          })
                        }
                        style={{ width: '100%', accentColor: '#BC4374' }}
                      />
                    </label>
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    flexWrap: 'wrap',
                    paddingTop: 10,
                    borderTop: '1px dashed rgba(24,24,27,0.2)',
                  }}
                >
                  <button
                    type="button"
                    disabled={isPaused}
                    className="btn btn-lift"
                    style={{ fontSize: '0.78rem', minHeight: 36, padding: '4px 12px' }}
                    onClick={() => onUndoByOwner(mode === 'duo' ? realtimeState?.role ?? 'host' : 'host')}
                  >
                    Urungkan edit saya
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: CAPTION & TANGGAL */}
            {activeTab === 'caption' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label
                    htmlFor="strip-caption-input"
                    style={{
                      display: 'block',
                      fontSize: '0.82rem',
                      fontWeight: 800,
                      color: '#18181B',
                      marginBottom: 8,
                    }}
                  >
                    TEKS CAPTION BAWAH
                  </label>
                  <input
                    id="strip-caption-input"
                    type="text"
                    maxLength={512}
                    disabled={isPaused}
                    value={caption}
                    placeholder="Tambahkan kenangan singkat..."
                    onChange={(e) => onChangeCaption(e.target.value)}
                    style={{
                      width: '100%',
                      height: 44,
                      padding: '0 14px',
                      borderRadius: 999,
                      border: '1.5px solid #18181B',
                      background: '#FAF7F2',
                      color: '#18181B',
                      fontFamily: 'var(--primitive-font-body)',
                      fontWeight: 600,
                    }}
                  />
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[
                    'Momentos Studio ✨',
                    'Besties Day Out ✌️',
                    'Kenangan 2026 ❤️',
                  ].map((presetText) => (
                    <button
                      key={presetText}
                      type="button"
                      disabled={isPaused}
                      className="btn btn-lift"
                      style={{ minHeight: 30, padding: '3px 10px', fontSize: '0.74rem' }}
                      onClick={() => onChangeCaption(presetText)}
                    >
                      + {presetText}
                    </button>
                  ))}
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 12,
                    border: '1.5px solid #18181B',
                    background: '#FAF7F2',
                    cursor: 'pointer',
                    fontSize: '0.84rem',
                    fontWeight: 700,
                    color: '#18181B',
                  }}
                >
                  <span>📅 Tampilkan Cap Tanggal Otomatis</span>
                  <input
                    type="checkbox"
                    checked={showDateStamp}
                    onChange={(e) => onChangeShowDateStamp(e.target.checked)}
                  />
                </label>
              </div>
            )}

            {/* TAB 5: FILTER WARNA FOTO */}
            {activeTab === 'filter' && (
              <div>
                {handFrameSession && handFrameSession.slots.length > 0 && (
                  <div
                    style={{
                      marginBottom: 18,
                      padding: 12,
                      borderRadius: 12,
                      background: '#FAF7F2',
                      border: '1.5px solid #18181B',
                    }}
                  >
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, marginBottom: 8 }}>
                      EFEK &amp; BINGKAI SLOT GESTUR
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                      {handFrameSession.slots.map((slot, idx) => (
                        <button
                          key={slot.id}
                          type="button"
                          className={`btn ${selectedSlotIdx === idx ? 'active-pill' : ''}`}
                          style={{ minHeight: 32, padding: '3px 10px', fontSize: '0.74rem' }}
                          onClick={() => setSelectedSlotIdx(idx)}
                        >
                          Frame #{idx + 1}
                        </button>
                      ))}
                    </div>

                    {handFrameSession.slots[selectedSlotIdx] && (
                      <>
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#52525B', marginBottom: 6 }}>
                          Efek Isi Frame:
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                          {HAND_FRAME_FILTERS.map((hf) => (
                            <button
                              key={hf.id}
                              type="button"
                              className={`btn btn-lift ${
                                handFrameSession.slots[selectedSlotIdx]?.filterId === hf.id ? 'active-pill' : ''
                              }`}
                              style={{ minHeight: 32, padding: '3px 10px', fontSize: '0.74rem' }}
                              onClick={() => void handleUpdateSlotStyle(selectedSlotIdx, { filterId: hf.id })}
                            >
                              {hf.name}
                            </button>
                          ))}
                        </div>

                        <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#52525B', marginBottom: 6 }}>
                          Gaya Bingkai:
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {HAND_FRAME_CHROMES.map((hc) => (
                            <button
                              key={hc.id}
                              type="button"
                              className={`btn btn-lift ${
                                handFrameSession.slots[selectedSlotIdx]?.chromeId === hc.id ? 'active-pill' : ''
                              }`}
                              style={{ minHeight: 32, padding: '3px 10px', fontSize: '0.74rem' }}
                              onClick={() => void handleUpdateSlotStyle(selectedSlotIdx, { chromeId: hc.id })}
                            >
                              {hc.name}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    color: '#18181B',
                    marginBottom: 12,
                  }}
                >
                  {handFrameSession ? 'FILTER FOTO UTAMA' : 'FILTER WARNA'} ({activeFilter.name})
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {PHOTO_FILTER_PRESETS.map((flt) => (
                    <button
                      key={flt.id}
                      type="button"
                      disabled={isPaused}
                      className={`btn btn-lift ${
                        selectedFilter === flt.id ? 'active-pill' : ''
                      }`}
                      style={{
                        minHeight: 38,
                        padding: '5px 12px',
                        fontSize: '0.78rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                      onClick={() => onChangeFilter(flt.id)}
                    >
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: '50%',
                          background: flt.previewBg,
                          border: '1px solid rgba(24,24,27,0.35)',
                        }}
                      />
                      {flt.name}
                    </button>
                  ))}
                </div>
                <p style={{ fontSize: '0.78rem', color: '#52525B', marginTop: 10 }}>
                  {activeFilter.description}
                </p>
              </div>
            )}

            <div
              style={{
                marginTop: 6,
                paddingTop: 14,
                borderTop: '1.5px solid rgba(24,24,27,0.1)',
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ flex: 1 }}
                disabled={isSaving}
                onClick={() => void handleQuickDownload()}
              >
                Simpan Perubahan (.PNG)
              </button>
              <button
                type="button"
                className="btn btn-lift"
                onClick={() => onNavigate('flipbook')}
              >
                🎞️ Flipbook
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
