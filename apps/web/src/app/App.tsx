import { isPublicScreen, publicPages, screenForPath } from './publicPages';
import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_STICKER_LIBRARY,
  type BoothMode,
  type CapturedFrame,
  type HandFrameSessionData,
  type ParticipantRole,
  type PhotoFilterId,
  type PlacedSticker,
  type RoomCapacity,
  type ScreenId,
  type StickerItem,
  type TemplateLayoutId,
} from '@momentos/shared';
import { GlassHeader } from '../components/GlassHeader';
import { SiteFooter } from '../components/SiteFooter';
import { DuoVoiceControls, RoomVoiceAudioHost } from '../components/DuoVoiceControls';
import {
  SeasonalAmbient,
  detectDefaultSeason,
} from '../components/SeasonalAmbient';
import { HomeScreen } from '../features/home/HomeScreen';
import {
  HowItWorksPage,
  ModesInfoPage,
  StudioFeaturesPage,
  PrivacyInfoPage,
} from '../features/info/InfoPages';
import { PartnerPage } from '../features/partner/PartnerPage';
import { EventPage } from '../features/event/EventPage';
import {
  extractEventKeyFromUrl,
  normalizeEventKey,
  type EventBoothConfig,
} from '../config/events';
import { RoomScreen } from '../features/room/RoomScreen';
import { FrameSelectScreen } from '../features/classic/FrameSelectScreen';
import { CameraScreen } from '../features/camera/CameraScreen';
import { EditorScreen } from '../features/editor/EditorScreen';
import { ExportScreen } from '../features/export/ExportScreen';
import type { HandFrameRetakeTarget } from '../features/handframe/HandFrameStudio';

const HandFrameStudio = React.lazy(() =>
  import('../features/handframe/HandFrameStudio').then((m) => ({
    default: m.HandFrameStudio,
  }))
);

const ENABLE_HANDFRAME =
  (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
    .VITE_ENABLE_HANDFRAME === 'true';
import { FlipbookScreen } from '../features/flipbook/FlipbookScreen';
import {
  realtimeClient,
  type RealtimeClientState,
} from '../lib/realtimeClient';

const INITIAL_FRAMES: CapturedFrame[] = [
  {
    id: 1,
    label: 'POSE 01',
    timestamp: '00:03',
    hostPose: '😊✌️',
    guestPose: '😄✨',
    accentBg: '#F5F0E8',
    retakeCount: 0,
  },
  {
    id: 2,
    label: 'POSE 02',
    timestamp: '00:07',
    hostPose: '😎🔥',
    guestPose: '🥳🫶',
    accentBg: '#EFE9DF',
    retakeCount: 0,
  },
  {
    id: 3,
    label: 'POSE 03',
    timestamp: '00:11',
    hostPose: '🤩📸',
    guestPose: '😆✌️',
    accentBg: '#EAE4DA',
    retakeCount: 0,
  },
  {
    id: 4,
    label: 'POSE 04',
    timestamp: '00:15',
    hostPose: '🥰🌸',
    guestPose: '🙌✨',
    accentBg: '#FAF7F2',
    retakeCount: 0,
  },
  {
    id: 5,
    label: 'POSE 05',
    timestamp: '00:19',
    hostPose: '😜🤟',
    guestPose: '🤩🎉',
    accentBg: '#F5F0E8',
    retakeCount: 0,
  },
  {
    id: 6,
    label: 'POSE 06',
    timestamp: '00:23',
    hostPose: '🥳💫',
    guestPose: '😍🫶',
    accentBg: '#EFE9DF',
    retakeCount: 0,
  },
  {
    id: 7,
    label: 'POSE 07',
    timestamp: '00:27',
    hostPose: '😉✨',
    guestPose: '😁✌️',
    accentBg: '#EAE4DA',
    retakeCount: 0,
  },
  {
    id: 8,
    label: 'POSE 08',
    timestamp: '00:31',
    hostPose: '🫶👑',
    guestPose: '🌸🥰',
    accentBg: '#FAF7F2',
    retakeCount: 0,
  },
];

export const App: React.FC<{ initialScreen?: ScreenId }> = ({ initialScreen }) => {
  const [activeScreen, showScreen] = useState<ScreenId>(() =>
    initialScreen ??
    (typeof window !== 'undefined' ? screenForPath(window.location.pathname) : 'home')
  );
  const [eventUrlKey, setEventUrlKey] = useState<string>(() =>
    typeof window !== 'undefined'
      ? extractEventKeyFromUrl(window.location.pathname, window.location.search) ?? ''
      : ''
  );
  const [activeEvent, setActiveEvent] = useState<EventBoothConfig | null>(null);
  useEffect(() => {
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const selector = '#main-content section, #main-content .page-intro, #main-content .clean-card, .site-footer-grid';
    const observed = new WeakSet<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.remove('clip-awaiting');
        entry.target.classList.add('clip-revealing');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    const observe = (section: Element) => {
      if (observed.has(section)) return;
      observed.add(section);
      if (section.getBoundingClientRect().top < window.innerHeight) return;
      section.classList.add('clip-awaiting');
      observer.observe(section);
    };
    document.querySelectorAll(selector).forEach(observe);
    const mutations = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector)) observe(node);
          node.querySelectorAll(selector).forEach(observe);
        }
      }
    });
    const main = document.getElementById('main-content');
    if (main) mutations.observe(main, { childList: true, subtree: true });
    return () => {
      mutations.disconnect();
      observer.disconnect();
      document.querySelectorAll('.clip-awaiting, .clip-revealing').forEach(section => section.classList.remove('clip-awaiting', 'clip-revealing'));
    };
  }, [activeScreen]);

  const lastPrintedPhotos = useRef<string[]>([]);
  const studioAccess = useRef({ modeChosen: false, cameraOpened: false, resultsReady: false });
  const canEnterClassicScreen = (screen: ScreenId) => {
    const access = studioAccess.current;
    if (screen === 'hand-frame') return ENABLE_HANDFRAME;
    if (screen === 'frame-select') return access.modeChosen;
    if (screen === 'camera') return access.cameraOpened;
    if (screen === 'editor' || screen === 'export') return access.resultsReady;
    return true;
  };
  const setActiveScreen = (screen: ScreenId, options?: { eventKey?: string }) => {
    if (screen === 'camera' && (
      activeScreen === 'frame-select' || realtimeClient.getState().snapshot
    )) studioAccess.current.cameraOpened = true;
    if (!canEnterClassicScreen(screen)) return;

    let path = isPublicScreen(screen) ? publicPages[screen].path : '/booth/';
    if (screen === 'event') {
      const nextKey = options?.eventKey !== undefined
        ? normalizeEventKey(options.eventKey)
        : eventUrlKey;
      if (options?.eventKey !== undefined) {
        setEventUrlKey(nextKey);
      }
      path = nextKey ? `/event/?key=${encodeURIComponent(nextKey)}` : '/event/';
    }
    if (typeof window !== 'undefined') {
      const currentFull = `${window.location.pathname}${window.location.search}`;
      if (currentFull !== path) {
        window.history.pushState({ screen }, '', path);
      } else {
        window.history.replaceState({ screen }, '', path);
      }
    }
    showScreen(screen);
  };
  const handleSyncEventUrlKey = (nextKey: string) => {
    const normalized = normalizeEventKey(nextKey);
    setEventUrlKey(normalized);
    if (typeof window !== 'undefined') {
      const nextPath = normalized ? `/event/?key=${encodeURIComponent(normalized)}` : '/event/';
      if (`${window.location.pathname}${window.location.search}` !== nextPath) {
        window.history.replaceState({ screen: 'event' }, '', nextPath);
      }
    }
  };
  const handleOpenEventDemo = (key: string) => {
    setActiveScreen('event', { eventKey: key });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  useEffect(() => {
    const pop = () => {
      const screen = window.history.state?.screen ?? screenForPath(window.location.pathname);
      const nextKey = extractEventKeyFromUrl(window.location.pathname, window.location.search) ?? '';
      setEventUrlKey(nextKey);
      if (canEnterClassicScreen(screen)) showScreen(screen);
      else showScreen('room');
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  useEffect(() => {
    const page = isPublicScreen(activeScreen) ? publicPages[activeScreen] : null;
    document.title = page?.title ?? 'Studio Foto | Momentos Clip';
    const meta = (key: string, content: string, attr = 'name') => {
      const tag = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`) ?? document.createElement('meta');
      tag.setAttribute(attr, key);
      tag.content = content;
      if (!tag.isConnected) document.head.append(tag);
    };
    meta('robots', page ? 'index,follow' : 'noindex,nofollow');
    meta('description', page?.description ?? 'Sesi studio photobooth pribadi.');
    meta('og:title', document.title, 'property');
    meta('og:description', page?.description ?? 'Sesi studio photobooth pribadi.', 'property');
    const origin = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_SITE_URL;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (origin && page) {
      canonical ??= document.createElement('link');
      canonical.rel = 'canonical';
      canonical.href = new URL(page.path, origin).href;
      if (!canonical.isConnected) document.head.append(canonical);
      meta('og:url', canonical.href, 'property');
    } else {
      canonical?.remove();
      document.querySelector('meta[property="og:url"]')?.remove();
    }
  }, [activeScreen]);

  const [mode, setMode] = useState<BoothMode>('solo');
  const [isNight, setIsNight] = useState<boolean>(false);
  const [season] = useState(() => detectDefaultSeason());
  const [takeCount, setTakeCount] = useState<number>(4);
  const [selectedFilter, setSelectedFilter] = useState<PhotoFilterId>('normal');
  const [frames, setFrames] = useState<CapturedFrame[]>(INITIAL_FRAMES);
  const [layout, setLayout] = useState<TemplateLayoutId>('strip-1x4');
  const [stripTint, setStripTint] = useState<string>('#FFFFFF');
  const [caption, setCaption] = useState<string>('');
  const [showDateStamp, setShowDateStamp] = useState<boolean>(true);
  const [stickers, setStickers] = useState<StickerItem[]>(
    DEFAULT_STICKER_LIBRARY.map((s) => ({ ...s, active: false }))
  );
  const [placedStickers, setPlacedStickers] = useState<PlacedSticker[]>([]);
  const [realtimeState, setRealtimeState] = useState<RealtimeClientState>(() =>
    realtimeClient.getState()
  );

  const roomCapacity: RoomCapacity =
    mode === 'duo' ? (realtimeState.snapshot?.maxParticipants ?? 2) : 2;
  const connectedRoomParticipants =
    realtimeState.snapshot?.participants.filter((p) => p.connected) ?? [];
  const canOpenResults = frames.slice(0, takeCount).every((frame) => {
    if (!frame.imageDataUrl) return false;
    if (mode !== 'duo') return true;
    const activeGuestRoles = connectedRoomParticipants
      .map((p) => p.role)
      .filter((r) => r !== 'host');
    if (activeGuestRoles.length === 0) {
      return Boolean(
        frame.guestImageDataUrl ||
          frame.guest2ImageDataUrl ||
          frame.guest3ImageDataUrl
      );
    }
    return activeGuestRoles.every((role) =>
      role === 'guest'
        ? Boolean(frame.guestImageDataUrl)
        : role === 'guest2'
        ? Boolean(frame.guest2ImageDataUrl)
        : Boolean(frame.guest3ImageDataUrl)
    );
  });
  studioAccess.current.resultsReady = canOpenResults;

  // Auto-dismiss floating room toast notification after 4.2s
  useEffect(() => {
    const noticeId = realtimeState.lastNotice?.id;
    if (!noticeId) return;
    const timer = window.setTimeout(() => {
      realtimeClient.dismissNotice(noticeId);
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [realtimeState.lastNotice?.id]);
  const inviteHandled = useRef(false);
  const [invite, setInvite] = useState<{ code: string; flipbook: boolean } | null>(null);
  useEffect(() => {
    if (!isPublicScreen(activeScreen)) realtimeClient.ensureTransport();
  }, [activeScreen]);
  const currentRoom = useRef<string | null>(null);
  const [cameraPose, setCameraPose] = useState(0);
  const [handFrameSession, setHandFrameSession] = useState<HandFrameSessionData | null>(null);
  const [handFrameRetake, setHandFrameRetake] = useState<HandFrameRetakeTarget | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isNight ? 'night' : 'day');
  }, [isNight]);

  // Auto-join Duo room via ?room=MMT-XXXX invite link
  useEffect(() => {
    if (typeof window === 'undefined' || inviteHandled.current || realtimeState.transport === 'connecting') return;
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('room');
    const flow = params.get('flow');
    if (inviteCode && inviteCode.trim()) {
      inviteHandled.current = true;
      const code = inviteCode.trim().toUpperCase();
      const saved = realtimeClient.getSavedSession();
      studioAccess.current.modeChosen = true;
      setMode('duo');
      if (realtimeState.transport !== 'websocket' || saved?.code !== code) realtimeClient.joinRoom(code, 'Guest');
      setInvite({ code, flipbook: flow === 'flipbook' });
      setActiveScreen('room');
    }
  }, [realtimeState.transport]);

  useEffect(() => {
    if (invite && realtimeState.snapshot?.code === invite.code) {
      setActiveScreen(invite.flipbook ? 'flipbook' : 'camera');
      setInvite(null);
    } else if (invite && realtimeState.lastError) setInvite(null);
  }, [invite, realtimeState.snapshot?.code, realtimeState.lastError]);

  useEffect(() => {
    return realtimeClient.subscribe((next) => {
      setRealtimeState(next);
      if (next.snapshot) {
        const newRoom = currentRoom.current !== next.snapshot.code;
        currentRoom.current = next.snapshot.code;
        setTakeCount(next.snapshot.takeCount);
        setSelectedFilter(next.snapshot.selectedFilter);
        setLayout(next.snapshot.layout);

        if (newRoom || next.snapshot.syncedFrames.length > 0) {
          setFrames((prev) =>
            (newRoom ? INITIAL_FRAMES : prev).map((fr, idx) => {
              const synced = next.snapshot?.syncedFrames.find(
                (sf) => sf.frameIndex === idx
              );
              if (!synced) return fr;
              return {
                ...fr,
                retakeCount: synced.retakes?.[next.role ?? 'host'] ?? fr.retakeCount,
                imageDataUrl: synced.hostDataUrl ?? fr.imageDataUrl,
                guestImageDataUrl: synced.guestDataUrl ?? fr.guestImageDataUrl,
                guest2ImageDataUrl: synced.guest2DataUrl ?? fr.guest2ImageDataUrl,
                guest3ImageDataUrl: synced.guest3DataUrl ?? fr.guest3ImageDataUrl,
              };
            })
          );
        }

        if (next.snapshot.editorState) {
          setStripTint(next.snapshot.editorState.stripTint);
          setCaption(next.snapshot.editorState.caption);
          setStickers(next.snapshot.editorState.stickers);
          if (Array.isArray(next.snapshot.editorState.placedStickers)) {
            setPlacedStickers(next.snapshot.editorState.placedStickers);
          }
        }
      } else if (currentRoom.current !== null) {
        currentRoom.current = null;
        showScreen('room');
        if (window.location.pathname !== '/booth/' || window.location.search) {
          window.history.replaceState({ screen: 'room' }, '', '/booth/');
        }
      }
    });
  }, []);

  const buildStickersForEvent = (eventConfig: EventBoothConfig | null): StickerItem[] => {
    const custom = (eventConfig?.customStickers ?? []).map((s) => ({
      ...s,
      owner: 'host' as const,
      active: false,
    }));
    const base = DEFAULT_STICKER_LIBRARY.map((s) => ({ ...s, active: false }));
    return [...custom, ...base];
  };

  const startFresh = (nextMode: BoothMode, preserveEvent = false) => {
    const eventToKeep = preserveEvent ? activeEvent : null;
    if (!preserveEvent) setActiveEvent(null);
    lastPrintedPhotos.current = [];
    studioAccess.current = { modeChosen: true, cameraOpened: false, resultsReady: false };
    currentRoom.current = null;
    if (realtimeClient.getState().snapshot) realtimeClient.leaveRoom();
    setMode(nextMode);
    setFrames(INITIAL_FRAMES);
    setCameraPose(0);
    setPlacedStickers([]);
    setStickers(buildStickersForEvent(eventToKeep));
    setCaption(eventToKeep?.defaultCaption ?? '');
    setStripTint(eventToKeep?.defaultStripTint ?? '#FFFFFF');
    if (eventToKeep) {
      setLayout(eventToKeep.defaultLayout);
      setTakeCount(eventToKeep.defaultTakeCount);
    }
    setShowDateStamp(true);
    setHandFrameSession(null);
    setHandFrameRetake(null);
  };
  const handleStartMode = (nextMode: BoothMode, targetScreen: ScreenId) => {
    startFresh(nextMode, false);
    if (targetScreen === 'camera') {
      studioAccess.current.cameraOpened = true;
    }
    setActiveScreen(targetScreen);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const handleStartEventBooth = (eventConfig: EventBoothConfig, nextMode: BoothMode) => {
    lastPrintedPhotos.current = [];
    studioAccess.current = {
      modeChosen: true,
      cameraOpened: nextMode === 'solo',
      resultsReady: false,
    };
    currentRoom.current = null;
    if (realtimeClient.getState().snapshot) realtimeClient.leaveRoom();
    setActiveEvent(eventConfig);
    setMode(nextMode);
    setTakeCount(eventConfig.defaultTakeCount);
    setLayout(eventConfig.defaultLayout);
    setStripTint(eventConfig.defaultStripTint);
    setCaption(eventConfig.defaultCaption);
    setFrames(INITIAL_FRAMES);
    setCameraPose(0);
    setPlacedStickers([]);
    setStickers(buildStickersForEvent(eventConfig));
    setShowDateStamp(true);
    setHandFrameSession(null);
    setHandFrameRetake(null);
    setActiveScreen(nextMode === 'solo' ? 'camera' : 'room');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const handleExitEventMode = () => {
    setActiveEvent(null);
    setStickers(DEFAULT_STICKER_LIBRARY.map((s) => ({ ...s, active: false })));
    setCaption('');
    setStripTint('#FFFFFF');
  };

  // Mic hanya boleh aktif di layar kamera & edit (dan Flipbook step kamera/edit).
  const isMicAllowedScreen =
    activeScreen === 'camera' || activeScreen === 'editor' || activeScreen === 'flipbook';
  useEffect(() => {
    if (!isMicAllowedScreen && realtimeClient.isMicrophoneEnabled()) {
      void realtimeClient.attachMicrophone(null).catch(() => {});
    }
  }, [isMicAllowedScreen]);

  const handleChangeTakeCount = (count: number) => {
    const clamped = Math.max(1, Math.min(8, Math.round(count) || 2));
    setTakeCount(clamped);
    realtimeClient.syncConfig({ takeCount: clamped });
  };

  const handleChangeFilter = (filter: PhotoFilterId) => {
    setSelectedFilter(filter);
    realtimeClient.syncConfig({ selectedFilter: filter });
  };

  const handleChangeLayout = (nextLayout: TemplateLayoutId) => {
    setLayout(nextLayout);
    realtimeClient.syncConfig({ layout: nextLayout });
  };

  const handleChangeRoomCapacity = (nextCapacity: RoomCapacity) => {
    realtimeClient.syncConfig({ maxParticipants: nextCapacity });
  };

  const handleLeaveRoomToSelection = () => {
    if (realtimeClient.getState().snapshot) {
      realtimeClient.leaveRoom();
    }
    setActiveScreen('room');
  };

  const handleChangeStripTint = (color: string) => {
    setStripTint(color);
    realtimeClient.sendEditorOperation('set-tint', { value: color });
  };

  const handleChangeCaption = (text: string) => {
    setCaption(text);
    realtimeClient.sendEditorOperation('set-caption', { value: text });
  };

  const handleCaptureFrame = (
    frameIndex: number,
    dataUrl: string,
    targetRole: ParticipantRole = 'host'
  ) => {
    setFrames((prev) =>
      prev.map((f, idx) => {
        if (idx !== frameIndex) return f;
        if (targetRole === 'guest') return { ...f, guestImageDataUrl: dataUrl };
        if (targetRole === 'guest2') return { ...f, guest2ImageDataUrl: dataUrl };
        if (targetRole === 'guest3') return { ...f, guest3ImageDataUrl: dataUrl };
        return {
          ...f,
          imageDataUrl: dataUrl,
          retakeCount: mode === 'solo' && f.imageDataUrl ? f.retakeCount + 1 : f.retakeCount,
        };
      })
    );
    if (mode === 'duo' && targetRole === (realtimeState.role ?? 'host')) {
      realtimeClient.syncCapturedFrame(frameIndex, dataUrl);
    }
  };

  const handleRetakeFrame = (frameId: number) => {
    setCameraPose(frameId - 1);
    setActiveScreen('camera');
  };

  const handleCompleteHandFrame = (session: HandFrameSessionData) => {
    setMode('solo');
    setHandFrameSession(session);
    setHandFrameRetake(null);
    const totalCount = Math.max(1, Math.min(8, 1 + session.slots.length));
    setTakeCount(totalCount);
    setFrames((prev) =>
      prev.map((fr, idx) => {
        if (idx === 0) {
          return { ...fr, label: 'FOTO UTAMA', imageDataUrl: session.mainImageDataUrl };
        }
        const slot = session.slots[idx - 1];
        if (slot) {
          return {
            ...fr,
            label: `FRAME #${idx}`,
            imageDataUrl: slot.styledCropDataUrl ?? slot.rawCropDataUrl ?? fr.imageDataUrl,
          };
        }
        return fr;
      })
    );
    studioAccess.current = { modeChosen: true, cameraOpened: true, resultsReady: true };
    setActiveScreen('editor');
  };

  const handleRetakeHandFrame = (target: HandFrameRetakeTarget | null) => {
    setHandFrameRetake(target);
    if (!target) {
      setHandFrameSession(null);
    }
    setActiveScreen('hand-frame');
  };

  const handleAddPlacedSticker = (stk: StickerItem): string => {
    const actor = realtimeState.role ?? 'host';
    const instanceId = `ps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: PlacedSticker = {
      instanceId,
      stickerId: stk.id,
      emoji: stk.emoji,
      label: stk.label,
      category: stk.category,
      badgeText: stk.badgeText,
      owner: actor,
      xPct: 30 + Math.round(Math.random() * 40),
      yPct: 25 + Math.round(Math.random() * 45),
      scale: 1,
      rotation: 0,
    };
    setPlacedStickers((prev) => [...prev, newItem]);
    realtimeClient.sendEditorOperation('add-sticker', { placedSticker: newItem });
    return instanceId;
  };

  const handleUpdatePlacedSticker = (
    instanceId: string,
    patch: Partial<Pick<PlacedSticker, 'xPct' | 'yPct' | 'scale' | 'rotation'>>
  ) => {
    setPlacedStickers((prev) =>
      prev.map((ps) => (ps.instanceId === instanceId ? { ...ps, ...patch } : ps))
    );
    realtimeClient.sendEditorOperation('update-sticker', { instanceId, patch });
  };

  const handleRemovePlacedSticker = (instanceId: string) => {
    setPlacedStickers((prev) => prev.filter((ps) => ps.instanceId !== instanceId));
    realtimeClient.sendEditorOperation('remove-sticker', { instanceId });
  };

  const handleUndoByOwner = (owner: ParticipantRole) => {
    if (realtimeState.snapshot) {
      realtimeClient.sendPersonalUndo();
      return;
    }
    setPlacedStickers((prev) => {
      const idx = [...prev].reverse().findIndex((ps) => ps.owner === owner);
      if (idx === -1) return prev;
      const realIdx = prev.length - 1 - idx;
      return prev.filter((_, i) => i !== realIdx);
    });
  };

  return (
    <>
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none' }}>
        <defs colorInterpolationFilters="sRGB">
          <filter id="clip-berry">
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncR type="table" tableValues=".32 .73 1" />
              <feFuncG type="table" tableValues=".06 .39 .96" />
              <feFuncB type="table" tableValues=".19 .51 .89" />
            </feComponentTransfer>
          </filter>
          <filter id="clip-tungsten"><feComponentTransfer>
            <feFuncR type="table" tableValues=".03 .53 1" /><feFuncG type="table" tableValues=".04 .45 .94" />
            <feFuncB type="table" tableValues=".15 .42 .78" />
          </feComponentTransfer></filter>
          <filter id="clip-cross"><feComponentTransfer>
            <feFuncR type="table" tableValues=".05 .45 1" /><feFuncG type="table" tableValues=".13 .54 .89" />
            <feFuncB type="table" tableValues=".07 .45 .98" />
          </feComponentTransfer></filter>
        </defs>
      </svg>
      <a href="#main-content" className="skip-link">
        Lewati ke Konten Utama
      </a>

      {activeScreen === 'home' && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Momentos Clip', inLanguage: 'id',
        applicationCategory: 'MultimediaApplication', operatingSystem: 'Web', description: publicPages.home.description,
      }).replaceAll('<', '\\u003c') }} />}
      <SeasonalAmbient
        season={season}
        isNight={isNight}
        blurred={activeScreen !== 'home'}
      />

      <GlassHeader
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        mode={mode}
        isNight={isNight}
        onToggleNight={() => setIsNight((prev) => !prev)}
      />

      {realtimeState.lastNotice && (
        <div
          className="room-floating-toast"
          data-kind={realtimeState.lastNotice.kind}
          role="status"
          aria-live="polite"
        >
          <span aria-hidden="true">
            {realtimeState.lastNotice.kind === 'leave'
              ? '👋'
              : realtimeState.lastNotice.kind === 'join'
              ? '✨'
              : '👥'}
          </span>
          <span>{realtimeState.lastNotice.message}</span>
          <button
            type="button"
            className="room-floating-toast-close"
            aria-label="Tutup notifikasi"
            onClick={() => realtimeClient.dismissNotice(realtimeState.lastNotice?.id)}
          >
            ×
          </button>
        </div>
      )}

      <div className="app-shell">
        <main id="main-content" tabIndex={-1}>
          {activeEvent &&
            (activeScreen === 'room' ||
              activeScreen === 'frame-select' ||
              activeScreen === 'camera' ||
              activeScreen === 'editor' ||
              activeScreen === 'export') && (
              <div
                className="clean-card card-tone-cream active-event-banner"
                style={{ borderColor: activeEvent.accentColor }}
              >
                <div className="active-event-banner-info">
                  <span
                    className="pill-tag"
                    style={{
                      background: activeEvent.accentColor,
                      color: '#FFFFFF',
                      borderColor: activeEvent.accentColor,
                      fontSize: '0.7rem',
                      fontWeight: 700,
                    }}
                  >
                    Mode Event
                  </span>
                  <strong>{activeEvent.title}</strong>
                  <span className="text-muted" style={{ fontSize: '0.82rem' }}>
                    {activeEvent.defaultCaption}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-lift"
                    style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                    onClick={() => handleOpenEventDemo(activeEvent.key)}
                  >
                    Halaman Event
                  </button>
                  <button
                    type="button"
                    className="btn btn-lift"
                    style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.76rem' }}
                    onClick={handleExitEventMode}
                  >
                    Keluar Mode Event
                  </button>
                </div>
              </div>
            )}

          {activeScreen === 'home' && (
            <HomeScreen
              mode={mode}
              isNight={isNight}
              onStartMode={handleStartMode}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'how-it-works' && (
            <HowItWorksPage
              mode={mode}
              isNight={isNight}
              onStartMode={handleStartMode}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'modes-info' && (
            <ModesInfoPage
              mode={mode}
              isNight={isNight}
              onStartMode={handleStartMode}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'studio-features' && (
            <StudioFeaturesPage
              mode={mode}
              isNight={isNight}
              onStartMode={handleStartMode}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'privacy-info' && (
            <PrivacyInfoPage
              mode={mode}
              isNight={isNight}
              onStartMode={handleStartMode}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'partner' && (
            <PartnerPage
              onSelectScreen={setActiveScreen}
              onOpenEventDemo={handleOpenEventDemo}
            />
          )}

          {activeScreen === 'event' && (
            <EventPage
              initialKey={eventUrlKey}
              onSyncUrlKey={handleSyncEventUrlKey}
              onStartEventBooth={handleStartEventBooth}
              onSelectScreen={setActiveScreen}
            />
          )}

          {activeScreen === 'room' && (
            <RoomScreen
              mode={mode}
              onChangeMode={(nextMode) => startFresh(nextMode, Boolean(activeEvent))}
              realtimeState={realtimeState}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'frame-select' && (
            <FrameSelectScreen
              mode={mode}
              roomCapacity={roomCapacity}
              connectedCount={connectedRoomParticipants.length}
              isHost={(realtimeState.role ?? 'host') === 'host'}
              onChangeRoomCapacity={handleChangeRoomCapacity}
              onLeaveRoom={handleLeaveRoomToSelection}
              layout={layout}
              onChangeLayout={handleChangeLayout}
              takeCount={takeCount}
              onChangeTakeCount={handleChangeTakeCount}
              roomCode={realtimeState.snapshot?.code ?? null}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'camera' && (
            <CameraScreen
              mode={mode}
              roomCapacity={roomCapacity}
              onChangeRoomCapacity={handleChangeRoomCapacity}
              isNight={isNight}
              takeCount={takeCount}
              onChangeTakeCount={handleChangeTakeCount}
              selectedFilter={selectedFilter}
              onChangeFilter={handleChangeFilter}
              layout={layout}
              onChangeLayout={handleChangeLayout}
              frames={frames}
              canOpenResults={canOpenResults}
              initialPose={cameraPose}
              onCaptureFrame={handleCaptureFrame}
              realtimeState={realtimeState}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'editor' && (
            <EditorScreen
              lastPrintedPhotos={lastPrintedPhotos}
              mode={mode}
              roomCapacity={roomCapacity}
              takeCount={takeCount}
              frames={frames}
              onRetakeFrame={handleRetakeFrame}
              layout={layout}
              onChangeLayout={handleChangeLayout}
              selectedFilter={selectedFilter}
              onChangeFilter={handleChangeFilter}
              stripTint={stripTint}
              onChangeStripTint={handleChangeStripTint}
              caption={caption}
              onChangeCaption={handleChangeCaption}
              showDateStamp={showDateStamp}
              onChangeShowDateStamp={setShowDateStamp}
              stickers={stickers}
              placedStickers={placedStickers}
              onAddPlacedSticker={handleAddPlacedSticker}
              onUpdatePlacedSticker={handleUpdatePlacedSticker}
              onRemovePlacedSticker={handleRemovePlacedSticker}
              onUndoByOwner={handleUndoByOwner}
              realtimeState={realtimeState}
              handFrameSession={handFrameSession}
              onUpdateHandFrameSession={(nextSession) => {
                setHandFrameSession(nextSession);
                setFrames((prev) =>
                  prev.map((fr, idx) => {
                    if (idx === 0) return { ...fr, imageDataUrl: nextSession.mainImageDataUrl };
                    const slot = nextSession.slots[idx - 1];
                    return slot
                      ? { ...fr, imageDataUrl: slot.styledCropDataUrl ?? slot.rawCropDataUrl ?? fr.imageDataUrl }
                      : fr;
                  })
                );
              }}
              onRetakeHandFrame={handleRetakeHandFrame}
              onNavigate={setActiveScreen}
            />
          )}

          {ENABLE_HANDFRAME && activeScreen === 'hand-frame' && (
            <React.Suspense fallback={null}>
              <HandFrameStudio
                initialSession={handFrameRetake ? handFrameSession : null}
                retakeTarget={handFrameRetake}
                onComplete={handleCompleteHandFrame}
                onBack={() => {
                  if (handFrameRetake) {
                    setHandFrameRetake(null);
                    setActiveScreen('editor');
                  } else {
                    setActiveScreen('room');
                  }
                }}
              />
            </React.Suspense>
          )}

          {activeScreen === 'flipbook' && (
            <FlipbookScreen
              mode={mode}
              onChangeMode={setMode}
              realtimeState={realtimeState}
              selectedFilter={selectedFilter}
              onChangeFilter={handleChangeFilter}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'export' && (
            <ExportScreen
              mode={mode}
              roomCapacity={roomCapacity}
              isNight={isNight}
              takeCount={takeCount}
              frames={frames}
              layout={layout}
              selectedFilter={selectedFilter}
              stripTint={stripTint}
              caption={caption}
              showDateStamp={showDateStamp}
              stickers={stickers}
              placedStickers={placedStickers}
              handFrameSession={handFrameSession}
              onNavigate={setActiveScreen}
            />
          )}
        </main>
      </div>
      {realtimeState.snapshot?.mode === 'duo' && isMicAllowedScreen && (
        <RoomVoiceAudioHost
          remoteAudio={realtimeState.remoteAudioStream}
          remoteAudios={realtimeState.remoteAudioStreams}
        />
      )}

      {realtimeState.snapshot?.mode === 'duo' && activeScreen === 'editor' && (
        <DuoVoiceControls variant="floating" />
      )}

      <SiteFooter onSelectScreen={setActiveScreen} />
    </>
  );
};
