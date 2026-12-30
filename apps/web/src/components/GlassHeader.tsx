import { publicPages, type PublicScreen } from '../app/publicPages';
import React from 'react';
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

export const GlassHeader: React.FC<GlassHeaderProps> = ({
  activeScreen,
  onSelectScreen,
  isNight,
  onToggleNight,
}) => {
  const navigate = (event: React.MouseEvent<HTMLAnchorElement>, page: ScreenId) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onSelectScreen(page);
    window.scrollTo({ top: 0 });
  };
  return (
    <header className="top-header-full">
      <div className="top-header-inner">
        {/* KIRI UJUNG: Brand Momentos */}
        <div className="header-left">
          <a href="/" className="brand-group" aria-label="Momentos Clip, beranda" onClick={event => navigate(event, 'home')}>
            <BrandLogo />
          </a>
        </div>

        {/* TENGAH: Navigasi Utama + Flipbook Studio Highlighted di Tengah */}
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

        {/* KANAN UJUNG: Switch Night Mode + Tombol Kerja Sama + Mulai Booth */}
        <div className="header-right">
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

          <button
            type="button"
            className="btn btn-primary-pop"
            style={{ minHeight: 40, padding: '8px 18px', fontSize: '0.86rem' }}
            onClick={() => {
              onSelectScreen('room');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            Mulai Booth
          </button>
        </div>
      </div>
    </header>
  );
};
