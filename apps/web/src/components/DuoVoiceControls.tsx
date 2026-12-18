import { useEffect, useMemo, useRef, useState } from 'react';
import type { ParticipantRole } from '@momentos/shared';
import { realtimeClient } from '../lib/realtimeClient';

function RemoteAudioPlayer({
  stream,
  onBlocked,
}: {
  stream: MediaStream;
  onBlocked: (blocked: boolean) => void;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = stream;
    onBlocked(false);
    void audio.play().catch(() => {
      if (audio.srcObject === stream) onBlocked(true);
    });
    return () => {
      audio.srcObject = null;
    };
  }, [stream, onBlocked]);
  return <audio ref={ref} autoPlay data-remote-voice="true" />;
}

/**
 * Persistent room-level audio host mounted once in App.tsx so remote voices
 * never drop or stutter when moving between Camera, Editor, Export, and Flipbook.
 */
export function RoomVoiceAudioHost({
  remoteAudio,
  remoteAudios,
}: {
  remoteAudio: MediaStream | null;
  remoteAudios?: Partial<Record<ParticipantRole, MediaStream>>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);

  const streams = useMemo(() => {
    if (remoteAudios && Object.keys(remoteAudios).length > 0) {
      return Object.entries(remoteAudios).filter(
        (entry): entry is [string, MediaStream] => Boolean(entry[1])
      );
    }
    return remoteAudio ? [['primary', remoteAudio] as [string, MediaStream]] : [];
  }, [remoteAudio, remoteAudios]);

  useEffect(() => {
    if (streams.length === 0) setPlaybackBlocked(false);
  }, [streams.length]);

  if (streams.length === 0) return null;

  return (
    <div ref={containerRef} className="room-voice-audio-host">
      {streams.map(([key, stream]) => (
        <RemoteAudioPlayer
          key={key}
          stream={stream}
          onBlocked={(blocked) => {
            if (blocked) setPlaybackBlocked(true);
          }}
        />
      ))}
      {playbackBlocked && (
        <button
          type="button"
          className="btn btn-lift room-voice-unblock-btn"
          onClick={() => {
            const elements = containerRef.current?.querySelectorAll<HTMLAudioElement>(
              'audio[data-remote-voice]'
            );
            if (!elements?.length) return;
            void Promise.all(Array.from(elements).map((el) => el.play()))
              .then(() => setPlaybackBlocked(false))
              .catch(() => setPlaybackBlocked(true));
          }}
        >
          🔊 Putar suara teman
        </button>
      )}
    </div>
  );
}

export function DuoVoiceControls({
  variant = 'inline',
}: {
  remoteAudio?: MediaStream | null;
  remoteAudios?: Partial<Record<ParticipantRole, MediaStream>>;
  variant?: 'inline' | 'floating';
}) {
  const request = useRef(0);
  const [micOn, setMicOn] = useState(() => realtimeClient.isMicrophoneEnabled());
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    return realtimeClient.subscribe((state) => {
      setMicOn(state.micEnabled);
    });
  }, []);

  async function toggleMic() {
    const attempt = ++request.current;
    setError('');
    if (realtimeClient.isMicrophoneEnabled()) {
      await realtimeClient.attachMicrophone(null).catch(() => {});
      return;
    }

    setRequesting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      const [track] = stream.getAudioTracks();
      if (!track) throw new Error('Mikrofon tidak ditemukan.');
      if (request.current !== attempt) {
        track.stop();
        return;
      }
      await realtimeClient.attachMicrophone(track);
    } catch (cause) {
      if (request.current !== attempt) return;
      void realtimeClient.attachMicrophone(null).catch(() => {});
      setError(
        cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? 'Izinkan akses mikrofon di pengaturan browser.'
          : 'Mikrofon tidak bisa diaktifkan. Cek perangkat, lalu coba lagi.'
      );
    } finally {
      if (request.current === attempt) setRequesting(false);
    }
  }

  const micLabel = requesting
    ? 'Meminta izin mikrofon'
    : micOn
    ? 'Matikan mikrofon'
    : 'Nyalakan mikrofon';

  return (
    <div className={`duo-voice-controls ${variant === 'floating' ? 'duo-voice-floating' : ''}`}>
      <button
        type="button"
        className={`duo-mic-button ${variant === 'floating' ? 'duo-mic-pill' : ''}`}
        aria-label={micLabel}
        title={micLabel}
        aria-pressed={micOn}
        disabled={requesting}
        onClick={() => void toggleMic()}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="9" y="2.5" width="6" height="12" rx="3" />
          <path d="M5 10.5v1a7 7 0 0 0 14 0v-1M12 18.5v3" />
          {!micOn && <path d="M3 3l18 18" />}
        </svg>
        {variant === 'floating' && (
          <span className="duo-mic-pill-label">{micOn ? 'Mic Nyala' : 'Mic Mati'}</span>
        )}
      </button>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
