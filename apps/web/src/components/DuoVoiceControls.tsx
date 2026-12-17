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

export function DuoVoiceControls({
  remoteAudio,
  remoteAudios,
}: {
  remoteAudio: MediaStream | null;
  remoteAudios?: Partial<Record<ParticipantRole, MediaStream>>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const microphone = useRef<MediaStreamTrack | null>(null);
  const request = useRef(0);
  const [micOn, setMicOn] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [error, setError] = useState('');

  const streams = useMemo(() => {
    if (remoteAudios && Object.keys(remoteAudios).length > 0) {
      return Object.entries(remoteAudios).filter(
        (entry): entry is [string, MediaStream] => Boolean(entry[1])
      );
    }
    return remoteAudio ? [['primary', remoteAudio] as [string, MediaStream]] : [];
  }, [remoteAudio, remoteAudios]);

  useEffect(() => () => {
    request.current += 1;
    if (microphone.current) {
      microphone.current.stop();
      microphone.current = null;
      void realtimeClient.attachMicrophone(null).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (streams.length === 0) setPlaybackBlocked(false);
  }, [streams.length]);

  async function toggleMic() {
    const attempt = ++request.current;
    setError('');
    if (microphone.current) {
      microphone.current.stop();
      microphone.current = null;
      setMicOn(false);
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
      microphone.current = track;
      track.addEventListener('ended', () => {
        if (microphone.current !== track) return;
        microphone.current = null;
        setMicOn(false);
        void realtimeClient.attachMicrophone(null).catch(() => {});
      });
      await realtimeClient.attachMicrophone(track);
      if (request.current === attempt && microphone.current === track) setMicOn(true);
    } catch (cause) {
      if (request.current !== attempt) return;
      microphone.current?.stop();
      microphone.current = null;
      void realtimeClient.attachMicrophone(null).catch(() => {});
      setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? 'Izinkan akses mikrofon di pengaturan browser.'
        : 'Mikrofon tidak bisa diaktifkan. Cek perangkat, lalu coba lagi.');
    } finally {
      if (request.current === attempt) setRequesting(false);
    }
  }

  const micLabel = requesting ? 'Meminta izin mikrofon' : micOn ? 'Matikan mikrofon' : 'Nyalakan mikrofon';

  return (
    <div ref={containerRef} className="duo-voice-controls">
      {streams.map(([key, stream]) => (
        <RemoteAudioPlayer
          key={key}
          stream={stream}
          onBlocked={(blocked) => {
            if (blocked) setPlaybackBlocked(true);
          }}
        />
      ))}
      <button type="button" className="duo-mic-button" aria-label={micLabel} title={micLabel}
        aria-pressed={micOn} disabled={requesting} onClick={() => void toggleMic()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="2.5" width="6" height="12" rx="3" />
          <path d="M5 10.5v1a7 7 0 0 0 14 0v-1M12 18.5v3" />
          {!micOn && <path d="M3 3l18 18" />}
        </svg>
      </button>
      {streams.length > 0 && playbackBlocked && (
        <button type="button" className="btn btn-lift" onClick={() => {
          const elements = containerRef.current?.querySelectorAll<HTMLAudioElement>('audio[data-remote-voice]');
          if (!elements?.length) return;
          void Promise.all(Array.from(elements).map((el) => el.play()))
            .then(() => setPlaybackBlocked(false))
            .catch(() => setPlaybackBlocked(true));
        }}>Putar suara teman</button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
