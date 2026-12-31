import { publicPages, type PublicScreen } from '../app/publicPages';
import React, { useEffect, useRef, useState } from 'react';
import type { BoothMode, ScreenId } from '@momentos/shared';
import { BrandLogo } from './BrandLogo';
import { ThemeSwitch } from './ThemeSwitch';

interface GlassHeaderProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  mode: BoothMode;
  isNight: boolean;
  onToggleNight: () => void;
}

type CenterNavItem =
  | { kind: 'public'; id: PublicScreen; label: string }
  | { kind: 'special-flipbook'; id: 'flipbook'; label: string };

const CENTER_NAV_ITEMS: CenterNavItem[] = [
  { kind: 'public', id: 'how-it-works', label: 'Cara Kerja' },
  { kind: 'public', id: 'modes-info', label: 'Mode Solo & Duo' },
  { kind: 'special-flipbook', id: 'flipbook', label: '✨ Flipbook Studio' },
  { kind: 'public', id: 'studio-features', label: 'Fitur Studio' },
  { kind: 'public', id: 'privacy-info', label: 'Privasi' },
];

const PUBLIC_NAV_ITEMS = CENTER_NAV_ITEMS.filter(
  (item): item is { kind: 'public'; id: PublicScreen; label: string } => item.kind === 'public'
);

export const GlassHeader: React.FC<GlassHeaderProps> = ({
  activeScreen,
  onSelectScreen,
  isNight,
  onToggleNight,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (headerRef.current && target && !headerRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [activeScreen]);

  const navigate = (event: React.MouseEvent<HTMLAnchorElement>, page: ScreenId) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setMenuOpen(false);
    onSelectScreen(page);
    window.scrollTo({ top: 0 });
  };

  return (
    <header ref={headerRef} className="top-header-full">
      <div className="top-header-inner">
        {/* KIRI UJUNG: Brand Momentos */}
        <div className="header-left">
          <a href="/" className="brand-group" aria-label="Momentos Clip, beranda" onClick={event => navigate(event, 'home')}>
            <BrandLogo />
          </a>
        </div>

        {/* TENGAH (Desktop): Navigasi Utama + Flipbook Studio Highlighted di Tengah */}
        <nav className="header-center screen-nav" aria-label="Navigasi Utama">
          {CENTER_NAV_ITEMS.map((item) => {
            if (item.kind === 'special-flipbook') {
              const isActive = activeScreen === 'flipbook';
              return (
                <a
                  key={item.id}
                  href="/booth/"
                  aria-current={isActive ? 'page' : undefined}
                  className={`nav-link-clean nav-link-flipbook-special ${isActive ? 'active' : ''}`}
                  onClick={(event) => navigate(event, 'flipbook')}
                >
                  {item.label}
                </a>
              );
            }
            return (
              <a
                key={item.id}
                href={publicPages[item.id].path}
                aria-current={activeScreen === item.id ? 'page' : undefined}
                className={`nav-link-clean ${activeScreen === item.id ? 'active' : ''}`}
                onClick={(event) => navigate(event, item.id)}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* KANAN UJUNG: Desktop (Theme + Kerja Sama + Mulai Booth) | Mobile (Flipbook + Mulai Booth + Menu ☰) */}
        <div className="header-right">
          <div className="header-desktop-only">
            <ThemeSwitch isNight={isNight} onToggleNight={onToggleNight} />
            <a
              href={publicPages.partner.path}
              aria-current={activeScreen === 'partner' ? 'page' : undefined}
              className={`btn btn-lift header-partner-btn ${
                activeScreen === 'partner' || activeScreen === 'event' ? 'active-pill' : ''
              }`}
              style={{ minHeight: 40, padding: '8px 15px', fontSize: '0.84rem', textDecoration: 'none' }}
              onClick={(event) => navigate(event, 'partner')}
            >
              Kerja Sama
            </a>
          </div>

          <a
            href="/booth/"
            aria-current={activeScreen === 'flipbook' ? 'page' : undefined}
            className={`nav-link-clean nav-link-flipbook-special header-mobile-flipbook ${
              activeScreen === 'flipbook' ? 'active' : ''
            }`}
            onClick={(event) => navigate(event, 'flipbook')}
          >
            ✨ Flipbook
          </a>

          <button
            type="button"
            className="btn btn-primary-pop header-start-btn"
            style={{ minHeight: 40, padding: '8px 18px', fontSize: '0.86rem' }}
            onClick={() => {
              setMenuOpen(false);
              onSelectScreen('room');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            Mulai Booth
          </button>

          <button
            type="button"
            className="header-menu-toggle"
            aria-label={menuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav-menu"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              {menuOpen ? (
                <>
                  <path d="M6 6l12 12" />
                  <path d="M18 6L6 18" />
                </>
              ) : (
                <>
                  <path d="M4 7h16" />
                  <path d="M4 12h16" />
                  <path d="M4 17h16" />
                </>
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Dropdown Menu Khusus Mode HP (<= 900px) */}
      {menuOpen && (
        <nav id="mobile-nav-menu" className="mobile-nav-dropdown" aria-label="Menu Navigasi HP">
          {PUBLIC_NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={publicPages[item.id].path}
              aria-current={activeScreen === item.id ? 'page' : undefined}
              className={`mobile-nav-link ${activeScreen === item.id ? 'active' : ''}`}
              onClick={(event) => navigate(event, item.id)}
            >
              {item.label}
            </a>
          ))}
          <a
            href={publicPages.partner.path}
            aria-current={activeScreen === 'partner' ? 'page' : undefined}
            className={`mobile-nav-link ${
              activeScreen === 'partner' || activeScreen === 'event' ? 'active' : ''
            }`}
            onClick={(event) => navigate(event, 'partner')}
          >
            Kerja Sama Event
          </a>
          <div className="mobile-nav-theme-row">
            <span>{isNight ? 'Mode Malam' : 'Mode Siang'}</span>
            <ThemeSwitch isNight={isNight} onToggleNight={onToggleNight} />
          </div>
        </nav>
      )}
    </header>
  );
};
