import type { BoothMode, StickerItem, TemplateLayoutId } from '@momentos/shared';
import rawEvents from './events.json';

export interface EventBoothConfig {
  key: string;
  title: string;
  hostLabel: string;
  subtitle: string;
  dateLabel: string;
  startsAt: string;
  endsAt: string;
  accentColor: string;
  allowedModes: BoothMode[];
  defaultTakeCount: number;
  defaultLayout: TemplateLayoutId;
  defaultStripTint: string;
  defaultCaption: string;
  badgeText: string;
  customStickers: Omit<StickerItem, 'active' | 'owner'>[];
}

export type EventResolution =
  | { status: 'active'; event: EventBoothConfig }
  | { status: 'upcoming'; event: EventBoothConfig }
  | { status: 'expired'; event: EventBoothConfig }
  | { status: 'not-found'; normalizedKey: string };

export const EVENT_REGISTRY: EventBoothConfig[] = rawEvents as unknown as EventBoothConfig[];

export const DEMO_EVENT_KEY = 'DEMO-MOMENTOS';

export function normalizeEventKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function resolveEventByKey(rawKey: string, now: Date = new Date()): EventResolution {
  const normalizedKey = normalizeEventKey(rawKey);
  if (!normalizedKey) {
    return { status: 'not-found', normalizedKey: '' };
  }

  const event = EVENT_REGISTRY.find(
    (entry) => normalizeEventKey(entry.key) === normalizedKey
  );
  if (!event) {
    return { status: 'not-found', normalizedKey };
  }

  const nowMs = now.getTime();
  const startMs = Date.parse(event.startsAt);
  const endMs = Date.parse(event.endsAt);

  if (Number.isFinite(startMs) && nowMs < startMs) {
    return { status: 'upcoming', event };
  }
  if (Number.isFinite(endMs) && nowMs > endMs) {
    return { status: 'expired', event };
  }
  return { status: 'active', event };
}

export function extractEventKeyFromUrl(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const fromQuery = params.get('key');
  if (fromQuery && fromQuery.trim()) {
    return normalizeEventKey(fromQuery);
  }
  const match = pathname.match(/^\/event\/([^/?#]+)\/?$/i);
  if (match && match[1]) {
    try {
      return normalizeEventKey(decodeURIComponent(match[1]));
    } catch {
      return normalizeEventKey(match[1]);
    }
  }
  return null;
}
