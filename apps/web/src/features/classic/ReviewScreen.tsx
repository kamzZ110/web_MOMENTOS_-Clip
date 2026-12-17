import type { BoothMode, CapturedFrame, RoomCapacity, ScreenId } from '@momentos/shared';

interface ReviewScreenProps {
  mode: BoothMode;
  roomCapacity?: RoomCapacity;
  takeCount: number;
  frames: CapturedFrame[];
  onRetakeFrame: (id: number) => void;
  onNavigate: (screen: ScreenId) => void;
}

export function ReviewScreen({
  mode,
  roomCapacity = 2,
  takeCount,
  frames,
  onRetakeFrame,
  onNavigate,
}: ReviewScreenProps) {
  const isSquad = mode === 'duo' && roomCapacity === 4;

  return (
    <section className="page-stack">
      <h1 className="heading-h1">Periksa hasil foto</h1>
      <div className="grid-2">
        {frames.slice(0, takeCount).map((frame) => {
          const urls =
            mode === 'duo'
              ? [
                  frame.imageDataUrl,
                  frame.guestImageDataUrl,
                  ...(isSquad ? [frame.guest2ImageDataUrl, frame.guest3ImageDataUrl] : []),
                ].filter((u): u is string => Boolean(u))
              : [frame.imageDataUrl].filter((u): u is string => Boolean(u));

          return (
            <article className="clean-card" key={frame.id}>
              <h2>{frame.label}</h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: urls.length >= 2 ? '1fr 1fr' : '1fr',
                  gap: 4,
                  borderRadius: 10,
                  overflow: 'hidden',
                  marginBottom: 10,
                }}
              >
                {urls.map((url, i) => (
                  <img
                    key={i}
                    src={url}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      gridColumn: urls.length === 3 && i === 2 ? '1 / -1' : undefined,
                    }}
                    alt={`${frame.label} #${i + 1}`}
                  />
                ))}
              </div>
              <p>{Math.max(0, 3 - frame.retakeCount)} dari 3 pengulangan tersisa.</p>
              <button
                className="btn btn-lift"
                disabled={frame.retakeCount >= 3}
                onClick={() => onRetakeFrame(frame.id)}
              >
                Buka pose di kamera
              </button>
            </article>
          );
        })}
      </div>
      <button className="btn btn-primary-pop" onClick={() => onNavigate('editor')}>
        Pakai foto dan buka editor
      </button>
    </section>
  );
}
