import type { ScreenId } from '@momentos/shared';

type StepId = string | number;
type Step<T> = { id: T; label: string };
interface ProgressProps<T extends StepId> {
  steps: readonly Step<T>[];
  current: T;
  lastAvailable?: number;
  onSelect: (step: T) => void;
  disabled?: boolean;
}

export function StudioProgress<T extends StepId>({
  steps, current, lastAvailable, onSelect, disabled,
}: ProgressProps<T>) {
  const activeIndex = steps.findIndex(step => step.id === current);
  return (
    <nav className="studio-progress" aria-label="Tahapan sesi">
      <ol>
        {steps.map(({ id, label }, index) => {
          const active = index === activeIndex;
          const completed = index < activeIndex;
          const locked = index > (lastAvailable ?? activeIndex);
          return (
            <li key={id}>
              <button type="button" className="btn studio-progress-step" aria-current={active ? 'step' : undefined}
                data-completed={completed || undefined} disabled={disabled || active || locked} onClick={() => onSelect(id)}>
                <span aria-hidden="true">{completed ? '✓' : String(index + 1).padStart(2, '0')}</span>
                {label}
                {completed && <span className="sr-only"> selesai</span>}
                {locked && <span className="sr-only"> terkunci</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const CLASSIC_STEPS = [
  { id: 'room', label: 'Pilih Mode' },
  { id: 'frame-select', label: 'Pilih Frame' },
  { id: 'camera', label: 'Kamera' },
  { id: 'editor', label: 'Hasil & Edit' },
] as const satisfies readonly Step<ScreenId>[];

type ClassicStep = typeof CLASSIC_STEPS[number]['id'];

export function ClassicProgress({ current, onSelect, disabled, canOpenResults }: {
  current: ClassicStep;
  onSelect: (screen: ScreenId) => void;
  disabled?: boolean;
  canOpenResults?: boolean;
}) {
  return <StudioProgress steps={CLASSIC_STEPS} current={current} onSelect={onSelect}
    lastAvailable={canOpenResults ? 3 : undefined} disabled={disabled} />;
}
