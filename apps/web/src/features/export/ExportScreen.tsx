import React, { useEffect, useRef, useState } from 'react';
import type {
  BoothMode,
  CapturedFrame,
  ExportFormat,
  ExportStatus,
  HandFrameSessionData,
  PhotoFilterId,
  PlacedSticker,
  RoomCapacity,
  ScreenId,
  StickerItem,
  TemplateLayoutId,
} from '@momentos/shared';
import { InstantCameraRig } from '../../components/InstantCameraRig';
import {
  formatStripDateStamp,
  renderClassicCompositeDataUrl,
  renderHandFrameCompositeDataUrl,
  triggerFileDownload,
} from '../../lib/mediaEngine';

interface ExportScreenProps {
  mode: BoothMode;
  roomCapacity?: RoomCapacity;
  isNight?: boolean;
  takeCount: number;
  frames: CapturedFrame[];
  layout: TemplateLayoutId;
  selectedFilter: PhotoFilterId;
  stripTint: string;
  caption: string;
  showDateStamp?: boolean;
  stickers: StickerItem[];
  placedStickers?: PlacedSticker[];
  handFrameSession?: HandFrameSessionData | null;
  onNavigate: (screen: ScreenId) => void;
}

export const ExportScreen: React.FC<ExportScreenProps> = ({
  mode,
  roomCapacity = 2,
  isNight = false,
  takeCount,
  frames,
  layout,
  selectedFilter,
  stripTint,
  caption,
  showDateStamp = true,
  stickers,
  placedStickers = [],
  handFrameSession,
  onNavigate,
}) => {
  const [format, setFormat] = useState<ExportFormat>('png');
  const [status, setStatus] = useState<ExportStatus>('idle');
  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');
  const previewReadyRef = useRef(false);

  const visibleFrames = frames.slice(0, takeCount);
  const shownStickers = placedStickers.length > 0 ? placedStickers : stickers.filter((s) => s.active);

  const isSquad = mode === 'duo' && roomCapacity === 4;
  const exportFilename = handFrameSession
    ? `momentos-handframe-${handFrameSession.editorLayout}.${format}`
    : `momentos-${isSquad ? 'squad' : mode}-${layout}.${format}`;

  const dateStampText = showDateStamp ? formatStripDateStamp(mode) : undefined;

  const renderComposite = () =>
    handFrameSession
      ? renderHandFrameCompositeDataUrl({
          session: handFrameSession,
          frames: visibleFrames,
          layout,
          stripTint,
          selectedFilter,
          caption,
          dateStampText,
          stickers,
          placedStickers,
          format,
        })
      : renderClassicCompositeDataUrl({
          mode,
          roomCapacity,
          frames: visibleFrames,
          layout,
          stripTint,
          selectedFilter,
          caption,
          dateStampText,
          stickers,
          placedStickers,
          format,
        });

  useEffect(() => {
    let active = true;
    previewReadyRef.current = false;
    renderComposite()
      .then((url) => {
        if (active) {
          previewReadyRef.current = true;
          setPreviewDataUrl(url);
        }
      })
      .catch(() => {
        // Keep previous preview if transient
      });

    return () => {
      active = false;
    };
  }, [mode, roomCapacity, takeCount, frames, layout, selectedFilter, stripTint, caption, showDateStamp, stickers, placedStickers, format, handFrameSession]);

  const handleRealDownload = async () => {
    if (previewReadyRef.current && previewDataUrl) {
      triggerFileDownload(previewDataUrl, exportFilename);
      setStatus('success');
      return;
    }
    setStatus('rendering');
    try {
      const url = await renderComposite();
      if (!url) throw new Error('Render failed');
      previewReadyRef.current = true;
      setPreviewDataUrl(url);
      triggerFileDownload(url, exportFilename);
      setStatus('success');
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className="page-stack">
      <section>
        <div className="page-intro">
          <span className="eyebrow-text">Unduh Foto Classic</span>
          <h1 className="heading-h1" style={{ marginBottom: 12 }}>
            Cetak dan unduh hasil photobooth-mu.
          </h1>
          <p className="text-muted">
            Hasil dirender langsung menggunakan Canvas 2D resolusi tinggi sesuai template{' '}
            <strong>{layout}</strong>, filter <strong>{selectedFilter}</strong>, dan stiker
            aktif.
          </p>
        </div>

        <div className="grid-2" style={{ alignItems: 'center' }}>
          {/* Pratinjau Hasil Canvas 2D Nyata + Kamera */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            {previewDataUrl ? (
              <div
                style={{
                  background: '#FFFFFF',
                  padding: 16,
                  borderRadius: 20,
                  border: '1.5px solid #18181B',
                  boxShadow: '6px 6px 0px #18181B',
                  maxWidth: 340,
                }}
              >
                <img
                  src={previewDataUrl}
                  alt="Pratinjau Hasil Render Canvas 2D"
                  style={{ width: '100%', height: 'auto', borderRadius: 10, display: 'block' }}
                />
              </div>
            ) : (
              <InstantCameraRig
                mode={mode}
                isNight={isNight}
                badgeText={`FINAL ${layout.toUpperCase()}`}
                caption={caption}
                frames={visibleFrames.map((fr) => ({
                  id: fr.id,
                  label: fr.label,
                  hostPose: fr.hostPose,
                  guestPose: fr.guestPose,
                  bg: stripTint === '#FFFFFF' ? fr.accentBg : stripTint,
                  imageDataUrl: fr.imageDataUrl,
                }))}
              />
            )}

            {shownStickers.length > 0 && (
              <div className="text-muted" style={{ fontSize: '0.84rem', fontWeight: 700 }}>
                Stiker terpasang: {shownStickers.map((s) => s.emoji).join(' ')}
              </div>
            )}

            {handFrameSession && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {handFrameSession.mainImageDataUrl && (
                  <a
                    className="btn btn-lift"
                    style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                    href={handFrameSession.mainImageDataUrl}
                    download="Momentos-Foto-Utama.png"
                  >
                    Unduh Foto Utama
                  </a>
                )}
                {handFrameSession.slots.map((slot, idx) =>
                  (slot.styledCropDataUrl || slot.rawCropDataUrl) ? (
                    <a
                      key={slot.id}
                      className="btn btn-lift"
                      style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                      href={slot.styledCropDataUrl ?? slot.rawCropDataUrl}
                      download={`Momentos-Frame-${idx + 1}.png`}
                    >
                      Unduh Frame #{idx + 1}
                    </a>
                  ) : null
                )}
              </div>
            )}
          </div>

          {/* Panel Unduh Bersih */}
          <div className="clean-card" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <h2 className="heading-h2" style={{ marginBottom: 8 }}>
                Format Unduhan
              </h2>
              <p className="text-muted" style={{ fontSize: '0.92rem' }}>
                Klik tombol di bawah untuk mengunduh file gambar asli langsung dari browser ke
                perangkatmu.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 12 }}>
              <button
                type="button"
                className={`btn btn-lift ${format === 'png' ? 'active-pill' : ''}`}
                style={{ flex: 1 }}
                disabled={status === 'rendering'}
                aria-pressed={format === 'png'} onClick={() => { setFormat('png'); setStatus('idle'); }}
              >
                Format PNG (Tajam)
              </button>
              <button
                type="button"
                className={`btn btn-lift ${format === 'jpg' ? 'active-pill' : ''}`}
                style={{ flex: 1 }}
                disabled={status === 'rendering'}
                aria-pressed={format === 'jpg'} onClick={() => { setFormat('jpg'); setStatus('idle'); }}
              >
                Format JPG (Ringan)
              </button>
            </div>

            {status === 'rendering' && (
              <div role="status"
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: '#F7F3EC',
                  border: '1.5px solid #18181B',
                  fontWeight: 700,
                }}
              >
                ⏳ Merender Canvas 2D ke .{format.toUpperCase()}...
              </div>
            )}

            {status === 'success' && (
              <div role="status"
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: '#F7F3EC',
                  border: '1.5px solid #2F6A4A',
                  fontWeight: 700,
                }}
              >
                ✅ File <code>{exportFilename}</code> siap. Unduhan sudah dimulai.
              </div>
            )}

            {status === 'error' && (
              <div role="status"
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: '#F7F3EC',
                  border: '1.5px solid #B91C4A',
                  fontWeight: 700,
                }}
              >
                ⚠️ Gagal merender ekspor. Klik tombol di bawah untuk mengulangi tanpa kehilangan
                hasil editmu.
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary-pop"
              style={{ minHeight: 54, fontSize: '1rem' }}
              disabled={status === 'rendering'}
              onClick={handleRealDownload}
            >
              {status === 'error'
                ? `🔄 Coba Unduh Ulang (.${format.toUpperCase()})`
                : status === 'rendering' ? 'Menyiapkan file…' : `Unduh Foto (.${format.toUpperCase()})`}
            </button>

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-lift"
                style={{ flex: 1 }}
                onClick={() => onNavigate('editor')}
              >
                Kembali ke Editor
              </button>
              <button
                type="button"
                className="btn btn-secondary-pop"
                style={{ flex: 1 }}
                onClick={() => onNavigate('home')}
              >
                Sesi Baru
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Info Privasi & Cetak */}
      <section>
        <div className="section-header-center">
          <span className="eyebrow-text">Privasi &amp; Penyimpanan</span>
          <h2 className="heading-h1">Hasilmu milikmu sepenuhnya.</h2>
        </div>

        <div className="grid-2">
          <div className="clean-card">
            <div className="squircle-icon" style={{ background: '#F5F0E8' }}>
              🔐
            </div>
            <h3 className="heading-h2" style={{ marginBottom: 8 }}>
              Tanpa Public Share Link
            </h3>
            <p className="text-muted" style={{ fontSize: '0.92rem' }}>
              Kami tidak membuat tautan publik permanen atau galeri online. Pastikan kamu sudah
              mengunduh foto sebelum menutup tab browser.
            </p>
          </div>

          <div className="clean-card">
            <div className="squircle-icon" style={{ background: '#FAF7F2' }}>
              🖨️
            </div>
            <h3 className="heading-h2" style={{ marginBottom: 8 }}>
              Siap Cetak Fisik
            </h3>
            <p className="text-muted" style={{ fontSize: '0.92rem' }}>
              Format PNG menjaga detail warna tetap tajam bila kamu ingin mencetak strip foto
              di printer rumah atau cetak foto instan.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
