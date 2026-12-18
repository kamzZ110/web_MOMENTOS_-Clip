import { ClassicProgress } from '../../components/StudioProgress';
import React, { useEffect, useState } from 'react';
import {
  type BoothMode,
  type RoomCapacity,
  type ScreenId,
} from '@momentos/shared';
import { MiniCameraStripIcon } from '../../components/InstantCameraRig';
import {
  realtimeClient,
  type RealtimeClientState,
} from '../../lib/realtimeClient';

interface RoomScreenProps {
  mode: BoothMode;
  onChangeMode: (mode: BoothMode) => void;
  realtimeState: RealtimeClientState;
  onNavigate: (screen: ScreenId) => void;
}

const ENABLE_HANDFRAME =
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
    .VITE_ENABLE_HANDFRAME === 'true';

export const RoomScreen: React.FC<RoomScreenProps> = ({
  mode,
  onChangeMode,
  realtimeState,
  onNavigate,
}) => {
  const [guestInputCode, setGuestInputCode] = useState('');
  const [pending, setPending] = useState<'host-duo' | 'host-squad' | 'join' | 'recover' | null>(
    null
  );

  useEffect(() => {
    if (!pending) return;
    if (realtimeState.lastError) {
      setPending(null);
      return;
    }
    if (!realtimeState.snapshot || !realtimeState.role) return;

    if ((pending === 'host-duo' || pending === 'host-squad') && realtimeState.role === 'host') {
      setPending(null);
      onNavigate('frame-select');
    } else if (pending === 'join' && realtimeState.role !== 'host') {
      setPending(null);
      onNavigate('camera');
    } else if (pending === 'recover') {
      setPending(null);
      onNavigate('camera');
    }
  }, [pending, realtimeState.role, realtimeState.snapshot, realtimeState.lastError, onNavigate]);

  const liveSnapshot = realtimeState.snapshot;
  const savedSession = realtimeClient.getSavedSession();
  const activeCapacity: RoomCapacity = liveSnapshot?.maxParticipants ?? 2;

  const handlePasteCode = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setGuestInputCode(text.trim().toUpperCase());
      }
    } catch {
      // Clipboard access optional
    }
  };

  const handleStartSolo = () => {
    onChangeMode('solo');
    onNavigate('frame-select');
  };

  const handleStartHostRoom = (maxParticipants: RoomCapacity) => {
    onChangeMode('duo');
    setPending(maxParticipants === 4 ? 'host-squad' : 'host-duo');
    realtimeClient.createRoom({
      displayName: 'Host',
      mode: 'duo',
      maxParticipants,
    });
  };

  const handleJoinGuest = () => {
    const code = guestInputCode.trim().toUpperCase();
    if (!code) return;
    onChangeMode('duo');
    setPending('join');
    realtimeClient.joinRoom(code, 'Guest');
  };

  return (
    <div className="page-stack" style={{ maxWidth: 1020, margin: '0 auto' }}>
      <section>
        <ClassicProgress current="room" onSelect={onNavigate} />

        <div className="page-intro" style={{ marginBottom: 28 }}>
          <span className="eyebrow-text">Langkah 01 · Pilih Booth</span>
          <h1 className="heading-h1" style={{ marginBottom: 10 }}>
            Pilih mode photobooth online-mu.
          </h1>
          <p className="text-muted">
            Gratis, tanpa akun, dan tanpa watermark. Pilih foto sendiri (Solo), berdua (Duo),
            atau bareng gengmu hingga 4 orang (Squad).
          </p>
        </div>

        {/* Active Room Banner if user navigated back without leaving */}
        {liveSnapshot && (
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
            <div style={{ fontSize: '0.88rem' }}>
              <strong>
                ● Kamu masih terhubung di Room {liveSnapshot.code} (
                {liveSnapshot.maxParticipants === 4 ? 'Squad · 4 Orang' : 'Duo · 2 Orang'})
              </strong>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.8rem' }}
                onClick={() => onNavigate('camera')}
              >
                Kembali ke Kamera
              </button>
              <button
                type="button"
                className="btn btn-lift"
                style={{
                  minHeight: 36,
                  padding: '6px 14px',
                  fontSize: '0.8rem',
                  background: '#FFFFFF',
                  color: '#DC2626',
                  borderColor: '#DC2626',
                }}
                onClick={() => realtimeClient.leaveRoom()}
              >
                Keluar Room
              </button>
            </div>
          </div>
        )}

        {/* Recovery Prompt if saved session exists */}
        {!liveSnapshot && savedSession && (
          <div
            className="clean-card surface-light"
            style={{
              background: '#FEF3C7',
              borderColor: '#D97706',
              marginBottom: 20,
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ fontSize: '0.88rem' }}>
              <strong>
                🔄 Sesi Room Terakhir Terdeteksi ({savedSession.code} ·{' '}
                {savedSession.role.toUpperCase()})
              </strong>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary-pop"
                style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.8rem' }}
                onClick={() => {
                  onChangeMode('duo');
                  setPending('recover');
                  realtimeClient.rejoinSavedSession();
                }}
              >
                Pulihkan Sesi
              </button>
              <button
                type="button"
                className="btn btn-lift"
                style={{ minHeight: 36, padding: '6px 12px', fontSize: '0.78rem' }}
                onClick={() => realtimeClient.leaveRoom()}
              >
                Abaikan
              </button>
            </div>
          </div>
        )}

        {realtimeState.lastError && (
          <div
            className="clean-card surface-light"
            role="alert"
            style={{
              background: '#FEF2F2',
              borderColor: '#DC2626',
              color: '#DC2626',
              marginBottom: 20,
              padding: '12px 18px',
              fontSize: '0.88rem',
              fontWeight: 700,
            }}
          >
            <span style={{ color: '#DC2626' }}>⚠️ {realtimeState.lastError}</span>
          </div>
        )}

        {/* 3 Editorial Booth Cards (Solo / Duo / Squad) */}
        <div className="grid-3" style={{ marginBottom: 22 }}>
          {/* 1. Solo Booth */}
          <div
            className="clean-card interactive card-tone-neutral"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 18,
              borderColor: mode === 'solo' && !liveSnapshot ? '#C93B6B' : undefined,
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 14,
                }}
              >
                <span
                  className="pill-tag"
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                  }}
                >
                  1 Peserta
                </span>
                <MiniCameraStripIcon accentColor="#18181B" size={34} />
              </div>
              <h2 className="heading-h2" style={{ marginBottom: 8 }}>
                Solo Booth
              </h2>
              <p className="text-muted" style={{ fontSize: '0.9rem' }}>
                Photobooth online instan khusus untukmu sendiri. Pilih gaya frame, berpose,
                hias stiker, lalu simpan seketika.
              </p>
            </div>

            <button
              type="button"
              className="btn btn-primary-pop"
              style={{ width: '100%' }}
              onClick={handleStartSolo}
            >
              Mulai Solo ↗
            </button>
          </div>

          {/* 2. Duo Booth (2 Peserta — Featured) */}
          <div
            className="clean-card interactive card-tone-cream"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 18,
              borderColor: mode === 'duo' && activeCapacity === 2 ? '#C93B6B' : 'rgba(201, 59, 107, 0.42)',
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 14,
                  gap: 8,
                }}
              >
                <span
                  className="pill-tag"
                  style={{
                    fontSize: '0.72rem',
                    background: '#C93B6B',
                    color: '#FFFFFF',
                    borderColor: '#C93B6B',
                    fontWeight: 700,
                  }}
                >
                  ★ Populer · 2 Orang
                </span>
                <MiniCameraStripIcon accentColor="#C93B6B" size={34} />
              </div>
              <h2 className="heading-h2" style={{ marginBottom: 8 }}>
                Duo Booth
              </h2>
              <p className="text-muted" style={{ fontSize: '0.9rem' }}>
                Photobooth online jarak jauh untuk 2 orang. Foto real-time berdua bersama
                pasangan atau sahabat favoritmu.
              </p>
            </div>

            <button
              type="button"
              className="btn btn-secondary-pop"
              style={{ width: '100%' }}
              disabled={Boolean(pending)}
              onClick={() => handleStartHostRoom(2)}
            >
              Buat Room Duo (2 Orang) ↗
            </button>
          </div>

          {/* 3. Squad Booth (3–4 Peserta) */}
          <div
            className="clean-card interactive card-tone-neutral"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 18,
              borderColor: mode === 'duo' && activeCapacity === 4 ? '#C93B6B' : undefined,
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 14,
                  gap: 8,
                }}
              >
                <span
                  className="pill-tag"
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                  }}
                >
                  Grup · 3–4 Orang
                </span>
                <MiniCameraStripIcon accentColor="#6B5344" size={34} />
              </div>
              <h2 className="heading-h2" style={{ marginBottom: 8 }}>
                Squad Booth
              </h2>
              <p className="text-muted" style={{ fontSize: '0.9rem' }}>
                Photobooth online jarak jauh untuk 3 atau 4 orang. Undang satu geng masuk ke
                viewfinder kuadran 2×2 secara sinkron.
              </p>
            </div>

            <button
              type="button"
              className="btn btn-lift"
              style={{ width: '100%' }}
              disabled={Boolean(pending)}
              onClick={() => handleStartHostRoom(4)}
            >
              Buat Room Squad (4 Orang) ↗
            </button>
          </div>
        </div>

        {ENABLE_HANDFRAME && (
          <div className="handframe-entry">
            <div className="finder-emblem" aria-hidden="true"><i /></div>
            <div><small>LAB SOLO · PREMIUM</small><h3>Frame Tangan</h3><p>Bentuk bingkai dengan jari dan ambil dua foto dalam satu komposisi.</p></div>
            <button className="btn btn-lift" onClick={() => { onChangeMode('solo'); onNavigate('hand-frame'); }}>Coba prototipe</button>
          </div>
        )}

        {/* Bottom "Punya Kode Room?" Join Bar (Works for both Duo 2 & Squad 4 rooms) */}
        <div
          className="clean-card card-tone-neutral"
          style={{
            padding: '18px 22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 220 }}>
            <div
              aria-hidden="true"
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                border: '1.5px solid #18181B',
                background: '#F5F0E8',
                color: '#18181B',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.15rem',
                flexShrink: 0,
              }}
            >
              🔑
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.98rem' }}>
                Punya Kode Room?
              </div>
              <div className="text-muted" style={{ fontSize: '0.82rem' }}>
                Masukkan kode booth untuk bergabung ke room Duo (2 orang) atau Squad (4 orang).
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              flex: 1,
              justifyContent: 'flex-end',
            }}
          >
            <input
              id="guest-code-input"
              type="text"
              placeholder="Contoh: MMT-A24EF896B1"
              aria-label="Masukkan kode room"
              value={guestInputCode}
              onChange={(e) => setGuestInputCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && guestInputCode.trim()) {
                  handleJoinGuest();
                }
              }}
              style={{
                minWidth: 195,
                height: 42,
                padding: '0 16px',
                borderRadius: 999,
                border: '1.5px solid #18181B',
                background: '#FAF7F2',
                color: '#18181B',
                fontFamily: 'var(--primitive-font-heading)',
                fontSize: '0.92rem',
                fontWeight: 800,
                letterSpacing: '0.06em',
              }}
            />
            <button
              type="button"
              className="btn btn-lift"
              style={{ minHeight: 42, padding: '6px 14px', fontSize: '0.8rem' }}
              onClick={() => void handlePasteCode()}
            >
              📋 Tempel
            </button>
            <button
              type="button"
              className="btn btn-primary-pop"
              style={{ minHeight: 42, padding: '8px 20px', fontSize: '0.86rem' }}
              disabled={!guestInputCode.trim() || Boolean(pending)}
              onClick={handleJoinGuest}
            >
              Gabung →
            </button>
          </div>
        </div>

        {pending && (
          <p role="status" style={{ marginTop: 12, textAlign: 'center', fontWeight: 700, fontSize: '0.86rem' }}>
            {pending === 'host-squad'
              ? 'Membuat room Squad (4 orang) sebagai Host…'
              : pending === 'host-duo'
              ? 'Membuat room Duo (2 orang) sebagai Host…'
              : pending === 'recover'
              ? 'Memulihkan sesi…'
              : 'Menghubungkan ke room…'}
          </p>
        )}

        {/* Subtle Realtime Transport Footer */}
        <div
          style={{
            marginTop: 14,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 10,
            fontSize: '0.76rem',
            opacity: 0.75,
            flexWrap: 'wrap',
          }}
        >
          <span>
            Sinyal Room:{' '}
            {realtimeState.transport === 'websocket'
              ? '🟢 Server Duo & Squad terhubung'
              : '🟡 Mode lokal di perangkat ini'}
          </span>
          {liveSnapshot && (
            <>
              <span>·</span>
              <span>
                Room Aktif: <strong>{liveSnapshot.code}</strong>
              </span>
            </>
          )}
        </div>
      </section>
    </div>
  );
};
