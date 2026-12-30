import React, { useEffect, useState } from 'react';
import { CLASSIC_TEMPLATE_PRESETS, type BoothMode, type ScreenId } from '@momentos/shared';
import {
  DEMO_EVENT_KEY,
  normalizeEventKey,
  resolveEventByKey,
  type EventBoothConfig,
} from '../../config/events';

interface EventPageProps {
  initialKey: string;
  onSyncUrlKey: (nextKey: string) => void;
  onStartEventBooth: (event: EventBoothConfig, mode: BoothMode) => void;
  onSelectScreen: (screen: ScreenId) => void;
}

export const EventPage: React.FC<EventPageProps> = ({
  initialKey,
  onSyncUrlKey,
  onStartEventBooth,
  onSelectScreen,
}) => {
  const [submittedKey, setSubmittedKey] = useState<string>(() => normalizeEventKey(initialKey));
  const [inputKey, setInputKey] = useState<string>(() => normalizeEventKey(initialKey));
  const [showSwitcher, setShowSwitcher] = useState(false);

  useEffect(() => {
    const normalized = normalizeEventKey(initialKey);
    setSubmittedKey(normalized);
    setInputKey(normalized);
    setShowSwitcher(false);
  }, [initialKey]);

  const resolution = submittedKey ? resolveEventByKey(submittedKey) : null;

  const applyKey = (raw: string) => {
    const normalized = normalizeEventKey(raw);
    setInputKey(normalized);
    setSubmittedKey(normalized);
    setShowSwitcher(false);
    onSyncUrlKey(normalized);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    applyKey(inputKey);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setInputKey(normalizeEventKey(text));
    } catch {
      // Clipboard optional
    }
  };

  const layoutLabel = (layoutId: string) =>
    CLASSIC_TEMPLATE_PRESETS.find((preset) => preset.id === layoutId)?.name ?? layoutId;

  return (
    <div className="page-stack" style={{ maxWidth: 880, margin: '0 auto' }}>
      <section>
        {/* 1. Active Event Mini Welcome Screen */}
        {resolution?.status === 'active' && !showSwitcher ? (
          <div
            className="clean-card card-tone-cream event-welcome-card"
            style={{ borderColor: resolution.event.accentColor }}
          >
            <div className="event-welcome-top">
              <span
                className="pill-tag"
                style={{
                  background: resolution.event.accentColor,
                  color: '#FFFFFF',
                  borderColor: resolution.event.accentColor,
                  fontSize: '0.74rem',
                  fontWeight: 700,
                }}
              >
                {resolution.event.badgeText}
              </span>
              <span className="text-muted" style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                {resolution.event.dateLabel}
              </span>
            </div>

            <div style={{ textAlign: 'center', maxWidth: 620, margin: '18px auto 26px' }}>
              <div className="text-muted" style={{ fontSize: '0.84rem', marginBottom: 6 }}>
                {resolution.event.hostLabel}
              </div>
              <h1 className="heading-display" style={{ marginBottom: 14 }}>
                {resolution.event.title}
              </h1>
              <p className="text-muted" style={{ fontSize: '1rem' }}>
                {resolution.event.subtitle}
              </p>
            </div>

            {/* Included Event Presets Preview */}
            <div className="event-preset-strip">
              <div className="event-preset-chip">
                <span className="event-preset-label">Frame Default</span>
                <strong>{layoutLabel(resolution.event.defaultLayout)}</strong>
              </div>
              <div className="event-preset-chip">
                <span className="event-preset-label">Teks Strip</span>
                <strong>{resolution.event.defaultCaption}</strong>
              </div>
              <div className="event-preset-chip">
                <span className="event-preset-label">Stiker Khusus</span>
                <strong>
                  {resolution.event.customStickers.length > 0
                    ? `${resolution.event.customStickers.length} Stiker Event`
                    : 'Paket Standar'}
                </strong>
              </div>
            </div>

            {/* Start Booth CTAs */}
            <div className="event-welcome-actions">
              {resolution.event.allowedModes.includes('solo') && (
                <button
                  type="button"
                  className="btn btn-primary-pop"
                  style={{ minHeight: 50, padding: '12px 26px' }}
                  onClick={() => onStartEventBooth(resolution.event, 'solo')}
                >
                  Mulai Foto Solo ↗
                </button>
              )}
              {resolution.event.allowedModes.includes('duo') && (
                <button
                  type="button"
                  className="btn btn-secondary-pop"
                  style={{ minHeight: 50, padding: '12px 24px' }}
                  onClick={() => onStartEventBooth(resolution.event, 'duo')}
                >
                  Buat Room Duo / Squad ↗
                </button>
              )}
            </div>

            <div className="event-welcome-footer">
              <span className="text-muted" style={{ fontSize: '0.8rem' }}>
                Kode Event: <code>{resolution.event.key}</code>
              </span>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="partner-inline-link"
                  onClick={() => setShowSwitcher(true)}
                >
                  Ganti Kode Event
                </button>
                <button
                  type="button"
                  className="partner-inline-link"
                  onClick={() => onSelectScreen('room')}
                >
                  Pakai Momentos Biasa
                </button>
              </div>
            </div>
          </div>
        ) : resolution?.status === 'expired' && !showSwitcher ? (
          /* 2. Expired Event Screen */
          <div className="clean-card card-tone-neutral" style={{ textAlign: 'center', padding: '40px 28px' }}>
            <span className="pill-tag" style={{ marginBottom: 14, fontSize: '0.74rem' }}>
              Event Berakhir · {resolution.event.dateLabel}
            </span>
            <h1 className="heading-h1" style={{ marginBottom: 12 }}>
              {resolution.event.title} sudah berakhir.
            </h1>
            <p className="text-muted" style={{ maxWidth: 540, margin: '0 auto 26px' }}>
              Terima kasih sudah ikut mengabadikan momen bersama! Masa aktif link &amp; kode event
              ini sudah selesai, tapi kamu tetap bisa mencoba photobooth Momentos Clip kapan saja.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary-pop"
                onClick={() => onSelectScreen('room')}
              >
                Coba Momentos Booth Biasa ↗
              </button>
              <button
                type="button"
                className="btn btn-lift"
                onClick={() => setShowSwitcher(true)}
              >
                Masukkan Kode Event Lain
              </button>
            </div>
          </div>
        ) : resolution?.status === 'upcoming' && !showSwitcher ? (
          /* 3. Upcoming Event Screen */
          <div className="clean-card card-tone-neutral" style={{ textAlign: 'center', padding: '40px 28px' }}>
            <span className="pill-tag" style={{ marginBottom: 14, fontSize: '0.74rem' }}>
              Segera Dibuka · {resolution.event.dateLabel}
            </span>
            <h1 className="heading-h1" style={{ marginBottom: 12 }}>
              Booth {resolution.event.title} belum dibuka.
            </h1>
            <p className="text-muted" style={{ maxWidth: 540, margin: '0 auto 26px' }}>
              Simpan link atau Kode Event <code>{resolution.event.key}</code> ini dan buka kembali
              saat hari acara berlangsung.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-lift"
                onClick={() => setShowSwitcher(true)}
              >
                Masukkan Kode Lain
              </button>
              <button
                type="button"
                className="btn btn-primary-pop"
                onClick={() => onSelectScreen('room')}
              >
                Coba Momentos Biasa
              </button>
            </div>
          </div>
        ) : (
          /* 4. Manual Event Key Entry (Direct /event/ or Broken Link Fallback or Not Found) */
          <div>
            <div className="page-intro" style={{ marginBottom: 28 }}>
              <h1 className="heading-h1" style={{ marginBottom: 10 }}>
                Masuk ke Booth Event Khusus.
              </h1>
              <p className="text-muted">
                Kalau link undangan event terpotong atau error, ketik <strong>Kode Event</strong>{' '}
                dari panitia di bawah ini. Jika masuk lewat link lengkap, kode otomatis terbaca.
              </p>
            </div>

            <div className="clean-card card-tone-neutral" style={{ padding: '26px 24px', marginBottom: 18 }}>
              <form onSubmit={handleSubmit} className="event-key-form">
                <label htmlFor="event-key-input" style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  Kode Event
                </label>
                <div className="event-key-input-row">
                  <input
                    id="event-key-input"
                    type="text"
                    placeholder={`Contoh: ${DEMO_EVENT_KEY}`}
                    value={inputKey}
                    onChange={(e) => setInputKey(e.target.value.toUpperCase())}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="btn btn-lift"
                    onClick={() => void handlePaste()}
                  >
                    Tempel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary-pop"
                    disabled={!normalizeEventKey(inputKey)}
                  >
                    Buka Booth →
                  </button>
                </div>

                {resolution?.status === 'not-found' && submittedKey && (
                  <div role="alert" className="partner-form-alert is-error">
                    Kode event <code>{resolution.normalizedKey}</code> tidak ditemukan. Cek ulang
                    ejaan huruf/tanda hubung atau tanyakan ke panitia acara.
                  </div>
                )}
              </form>
            </div>

            <div
              className="clean-card card-tone-cream"
              style={{
                padding: '18px 22px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 14,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.94rem', marginBottom: 2 }}>
                  Mau lihat contoh pengalaman tamu?
                </div>
                <div className="text-muted" style={{ fontSize: '0.84rem' }}>
                  Coba langsung demo booth event dengan key <code>{DEMO_EVENT_KEY}</code>, atau
                  ajukan kerja sama untuk acaramu sendiri.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-lift"
                  onClick={() => applyKey(DEMO_EVENT_KEY)}
                >
                  Coba Demo Event ↗
                </button>
                <button
                  type="button"
                  className="btn btn-secondary-pop"
                  onClick={() => onSelectScreen('partner')}
                >
                  Buat untuk Eventmu
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
