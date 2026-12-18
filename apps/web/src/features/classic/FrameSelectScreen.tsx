import { ClassicProgress } from '../../components/StudioProgress';
import React, { useState } from 'react';
import {
  CLASSIC_TEMPLATE_PRESETS,
  type BoothMode,
  type ClassicTemplatePreset,
  type RoomCapacity,
  type ScreenId,
  type TemplateLayoutId,
} from '@momentos/shared';

interface FrameSelectScreenProps {
  mode: BoothMode;
  roomCapacity?: RoomCapacity;
  connectedCount?: number;
  isHost?: boolean;
  onChangeRoomCapacity?: (capacity: RoomCapacity) => void;
  onLeaveRoom?: () => void;
  layout: TemplateLayoutId;
  onChangeLayout: (layout: TemplateLayoutId) => void;
  takeCount: number;
  onChangeTakeCount: (count: number) => void;
  roomCode?: string | null;
  onNavigate?: (screen: ScreenId) => void;
}

type FrameCategory = 'strips' | 'instant';

const STRIP_IDS: TemplateLayoutId[] = ['strip-1x4', 'vintage-ticket', 'film-35mm'];
const INSTANT_IDS: TemplateLayoutId[] = [
  'grid-2x2',
  'polaroid-duo',
  'editorial-scrapbook',
];

const MINI_POSES = ['😊', '✌️', '🤩', '🫶', '😎', '🥳', '😉', '🌸'];

export const FrameSelectScreen: React.FC<FrameSelectScreenProps> = ({
  mode,
  roomCapacity = 2,
  connectedCount = 1,
  isHost = true,
  onChangeRoomCapacity,
  onLeaveRoom,
  layout,
  onChangeLayout,
  takeCount,
  onChangeTakeCount,
  roomCode,
  onNavigate,
}) => {
  const initialCategory: FrameCategory = INSTANT_IDS.includes(layout)
    ? 'instant'
    : 'strips';
  const [category, setCategory] = useState<FrameCategory>(initialCategory);
  const [customPoseInput, setCustomPoseInput] = useState<string>(
    takeCount > 4 || takeCount === 1 ? String(takeCount) : '6'
  );
  const [isCustomPoseActive, setIsCustomPoseActive] = useState<boolean>(
    takeCount > 4 || takeCount === 1
  );

  const stripPresets = CLASSIC_TEMPLATE_PRESETS.filter((p) =>
    STRIP_IDS.includes(p.id)
  );
  const instantPresets = CLASSIC_TEMPLATE_PRESETS.filter((p) =>
    INSTANT_IDS.includes(p.id)
  );

  const presets = category === 'strips' ? stripPresets : instantPresets;
  const selectedIndex = Math.max(0, presets.findIndex(preset => preset.id === layout));
  const presetAtOffset = (offset: number) =>
    presets[(selectedIndex + offset + presets.length) % presets.length];

  const handleSwitchCategory = (nextCat: FrameCategory) => {
    setCategory(nextCat);
    if (nextCat === 'strips' && !STRIP_IDS.includes(layout)) {
      onChangeLayout(stripPresets[0].id);
    } else if (nextCat === 'instant' && !INSTANT_IDS.includes(layout)) {
      onChangeLayout(instantPresets[0].id);
    }
  };

  const renderStripMiniCard = (preset: ClassicTemplatePreset) => {
    const isSelected = layout === preset.id;
    const isFilm = preset.id === 'film-35mm';
    const isTicket = preset.id === 'vintage-ticket';

    return (
      <button
        key={preset.id}
        type="button"
        onClick={() => onChangeLayout(preset.id)}
        aria-pressed={isSelected}
        className="surface-light frame-carousel-card"
        style={{
          position: 'relative',
          padding: isFilm ? '14px 20px' : '16px 14px',
          borderRadius: isTicket ? 12 : 18,
          background: preset.frameTone,
          color: isFilm ? '#FAF3EA' : '#18181B',
          border: isSelected ? '3px solid #BC4374' : '1.5px solid #18181B',
          boxShadow: isSelected
            ? '0 10px 24px rgba(188, 67, 116, 0.22)'
            : '4px 4px 0px #18181B',
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {preset.isNew && (
          <span
            style={{
              position: 'absolute',
              top: -10,
              right: 12,
              background: '#BC4374',
              color: '#FFFFFF',
              fontSize: '0.64rem',
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
              border: '1.5px solid #18181B',
            }}
          >
            BARU
          </span>
        )}

        {/* Decorative Film Sprockets */}
        {isFilm && (
          <div
            style={{
              position: 'absolute',
              inset: '14px 6px',
              display: 'flex',
              justifyContent: 'space-between',
              pointerEvents: 'none',
            }}
          >
            {[0, 1].map((col) => (
              <div
                key={col}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                {Array.from({ length: 7 }).map((_, idx) => (
                  <span
                    key={idx}
                    style={{
                      width: 6,
                      height: 10,
                      borderRadius: 1.5,
                      background: '#FFFFFF',
                      opacity: 0.9,
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
        )}

        {isTicket && (
          <div
            style={{
              width: '100%',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '0.56rem',
              fontWeight: 800,
              color: '#9E325F',
              borderBottom: '1px dashed rgba(158,50,95,0.4)',
              paddingBottom: 4,
            }}
          >
            <span>ADMIT ONE</span>
            <span>#2026</span>
          </div>
        )}

        {/* Mini Pose Windows */}
        <div
          style={{
            width: '100%',
            display: 'grid',
            gridTemplateColumns: takeCount > 4 ? '1fr 1fr' : '1fr',
            gap: 6,
          }}
        >
          {Array.from({ length: takeCount }).map((_, idx) => (
            <div
              key={idx}
              style={{
                height: takeCount > 4 ? 36 : takeCount === 4 ? 40 : 52,
                borderRadius: 8,
                background: isFilm
                  ? '#2C282F'
                  : idx % 2 === 0
                  ? '#F5F0E8'
                  : '#EAE4DA',
                border: isFilm
                  ? '1px solid rgba(224,159,90,0.45)'
                  : '1px solid rgba(24,24,27,0.22)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: takeCount > 4 ? '0.95rem' : '1.15rem',
              }}
            >
              {MINI_POSES[idx % MINI_POSES.length]}
            </div>
          ))}
        </div>

        <div style={{ marginTop: 4, textAlign: 'center' }}>
          <div
            style={{
              fontFamily: 'var(--primitive-font-heading)',
              fontWeight: 800,
              fontSize: '0.92rem',
              color: isFilm ? '#E09F5A' : '#18181B',
            }}
          >
            {preset.name}
          </div>
          <div
            style={{
              fontSize: '0.7rem',
              opacity: 0.78,
              color: isFilm ? '#E5E7EB' : '#52525B',
            }}
          >
            {isSelected ? '✓ Terpilih' : 'Klik untuk pilih'}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="page-stack" style={{ maxWidth: 960, margin: '0 auto' }}>
      <section>
        {onNavigate && <ClassicProgress current="frame-select" onSelect={onNavigate} />}

        <div className="page-intro" style={{ marginBottom: 22 }}>
          <span className="eyebrow-text">
            Langkah 02 · Mode{' '}
            {mode === 'duo'
              ? roomCapacity === 4
                ? 'Squad (4 Orang)'
                : 'Duo (2 Orang)'
              : 'Solo'}
            {roomCode ? ` · Room ${roomCode}` : ''}
          </span>
          <h1 className="heading-h1" style={{ marginBottom: 8 }}>
            Pilih gaya <span className="font-upright-serif">frame</span>-mu.
          </h1>
          <p className="text-muted">
            Pilih bentuk photostrip atau kolase dan jumlah pose sebelum kamera terbuka.
          </p>
        </div>

        {mode === 'duo' && roomCode && isHost && onChangeRoomCapacity && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 18,
            }}
          >
            <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>Kapasitas Room:</span>
            <div className="room-capacity-switcher" role="group" aria-label="Pilih kapasitas room 2 atau 4 orang">
              <button
                type="button"
                aria-pressed={roomCapacity === 2}
                disabled={connectedCount > 2}
                title={
                  connectedCount > 2
                    ? 'Tidak bisa ubah ke 2 orang saat ada lebih dari 2 peserta aktif'
                    : 'Mode Duo (2 Orang)'
                }
                onClick={() => onChangeRoomCapacity(2)}
              >
                👥 Duo (2 Orang)
              </button>
              <button
                type="button"
                aria-pressed={roomCapacity === 4}
                onClick={() => onChangeRoomCapacity(4)}
              >
                👨‍👩‍👧‍👦 Squad (4 Orang)
              </button>
            </div>
          </div>
        )}

        <div className="frame-selection-controls">
          <fieldset className="frame-category-controls">
            <legend>Jenis frame</legend>
            <button
              type="button"
              className="btn frame-category-option" aria-pressed={category === 'strips'}
              style={{ minHeight: 36, padding: '6px 16px', fontSize: '0.82rem' }}
              onClick={() => handleSwitchCategory('strips')}
            >
              🎞️ Photo Strips
            </button>
            <button
              type="button"
              className="btn frame-category-option" aria-pressed={category === 'instant'}
              style={{ minHeight: 36, padding: '6px 16px', fontSize: '0.82rem' }}
              onClick={() => handleSwitchCategory('instant')}
            >
              🖼️ Instant &amp; Kolase
            </button>
          </fieldset>

          <fieldset className="frame-pose-controls">
            <legend>Jumlah pose</legend>
            {([2, 3, 4] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                className={`btn ${!isCustomPoseActive && takeCount === cnt ? 'active-pill' : ''}`}
                style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.8rem' }}
                onClick={() => {
                  setIsCustomPoseActive(false);
                  onChangeTakeCount(cnt);
                }}
              >
                {cnt} Pose
              </button>
            ))}

            <button
              type="button"
              className={`btn ${isCustomPoseActive || takeCount > 4 || takeCount === 1 ? 'active-pill' : ''}`}
              style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.8rem' }}
              onClick={() => {
                setIsCustomPoseActive(true);
                const parsed = Number.parseInt(customPoseInput, 10);
                const clamped = Number.isFinite(parsed)
                  ? Math.max(1, Math.min(8, parsed))
                  : 6;
                setCustomPoseInput(String(clamped));
                onChangeTakeCount(clamped);
              }}
            >
              ✏️ Kustom (Maks 8)
            </button>

            {(isCustomPoseActive || takeCount > 4 || takeCount === 1) && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: '#FAF7F2',
                  border: '1.5px solid #18181B',
                }}
              >
                <input
                  type="number"
                  min={1}
                  max={8}
                  aria-label="Input jumlah pose kustom (maksimal 8)"
                  value={customPoseInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setCustomPoseInput(raw);
                    const num = Number.parseInt(raw, 10);
                    if (Number.isFinite(num)) {
                      const clamped = Math.max(1, Math.min(8, num));
                      onChangeTakeCount(clamped);
                    }
                  }}
                  onBlur={() => {
                    const num = Number.parseInt(customPoseInput, 10);
                    const clamped = Number.isFinite(num)
                      ? Math.max(1, Math.min(8, num))
                      : takeCount;
                    setCustomPoseInput(String(clamped));
                    onChangeTakeCount(clamped);
                  }}
                  style={{
                    width: 48,
                    height: 28,
                    borderRadius: 999,
                    border: '1px solid rgba(24,24,27,0.35)',
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    background: '#FFFFFF',
                    color: '#18181B',
                  }}
                />
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#18181B' }}>
                  / 8 Pose
                </span>
              </div>
            )}
          </fieldset>
        </div>

        <div className="frame-carousel" role="group" aria-label="Pilihan frame">
          <button type="button" className="btn btn-lift carousel-chevron" aria-label="Frame sebelumnya"
            onClick={() => onChangeLayout(presetAtOffset(-1).id)}><span aria-hidden="true">‹</span></button>
          <div className="frame-carousel-track">
            {[-1, 0, 1].map(offset => {
              const preset = presetAtOffset(offset);
              if (category === 'strips') return renderStripMiniCard(preset);
              return (
                <button type="button" key={preset.id} className="surface-light frame-carousel-card instant-frame-card"
                  aria-pressed={layout === preset.id} onClick={() => onChangeLayout(preset.id)}>
                  <span className="instant-frame-sample" style={{ background: preset.frameTone }}
                    data-layout={preset.id} aria-hidden="true">
                    {MINI_POSES.slice(0, preset.id === 'polaroid-duo' ? 2 : 4).map((pose, index) => <span key={index}>{pose}</span>)}
                  </span>
                  <strong>{preset.name}</strong>
                  <small>{preset.description}</small>
                </button>
              );
            })}
          </div>
          <button type="button" className="btn btn-lift carousel-chevron" aria-label="Frame berikutnya"
            onClick={() => onChangeLayout(presetAtOffset(1).id)}><span aria-hidden="true">›</span></button>
        </div>

        {onNavigate && <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="btn btn-lift"
            onClick={() => {
              if (mode === 'duo' && roomCode && onLeaveRoom) {
                onLeaveRoom();
              } else {
                onNavigate('room');
              }
            }}
          >
            {mode === 'duo' && roomCode ? 'Keluar Room' : 'Ganti Mode'}
          </button>

          <button
            type="button"
            className="btn btn-primary-pop"
            style={{ minHeight: 50, padding: '10px 28px', fontSize: '0.96rem' }}
            onClick={() => onNavigate('camera')}
          >
            Lanjut ke Kamera ({takeCount} Pose)
          </button>
        </div>}
      </section>
    </div>
  );
};
