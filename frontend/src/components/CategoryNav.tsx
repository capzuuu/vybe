import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import './category-nav.css';

const CATEGORY_LINKS = [
  { to: '/', label: 'All', end: true },
  { to: '/tv', label: 'Series', end: false },
  { to: '/movies', label: 'Movies', end: false },
  { to: '/kdrama', label: 'K-Drama', end: false },
  { to: '/anime', label: 'Anime', end: false },
  { to: '/pinoy', label: 'Pinoy', end: false },
  { to: '/cdrama', label: 'C-Drama', end: false },
  { to: '/horror', label: 'Horror', end: false },
  { to: '/kids', label: 'Kids', end: false },
  { to: '/docs', label: 'Docs', end: false },
  { to: '/my-list', label: 'My List', end: false },
] as const;

const HIDE_DOWN_THRESHOLD = 12;
const SHOW_UP_THRESHOLD = 6;

function CategoryLinksList({
  onSelect,
  hidden = false,
}: {
  onSelect: () => void;
  hidden?: boolean;
}) {
  const { pathname } = useLocation();
  const listRef = useRef<HTMLDivElement | null>(null);

  // Keep the active category pill visible inside the horizontally scrollable row
  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('.category-nav__link--active');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
    }
  }, [pathname, hidden]);

  return (
    <div ref={listRef} className="category-nav__list">
      {CATEGORY_LINKS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          tabIndex={hidden ? -1 : undefined}
          onClick={onSelect}
          className={({ isActive }) =>
            `category-nav__link ${isActive ? 'category-nav__link--active' : ''}`
          }
        >
          {item.label}
        </NavLink>
      ))}
    </div>
  );
}

export function CategoryNav() {
  const isNativeApp = Capacitor.isNativePlatform();
  const anchorRef = useRef<HTMLElement | null>(null);

  const [isPinned, setIsPinned] = useState(false);
  const [isStickyVisible, setIsStickyVisible] = useState(false);

  useEffect(() => {
    let rafId: number | null = null;
    let lastY = Math.max(0, window.scrollY || 0);
    let directionAnchorY = lastY;
    let lastDirection: 'up' | 'down' | null = null;

    const evaluate = () => {
      rafId = null;
      const anchor = anchorRef.current;
      if (!anchor) return;

      // Skip work if hidden on desktop web
      if (anchor.offsetParent === null) {
        setIsPinned(false);
        setIsStickyVisible(false);
        return;
      }

      const currentY = Math.max(0, window.scrollY || 0);
      const headerEl = document.querySelector<HTMLElement>('.navbar');
      const navBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 64;
      const anchorRect = anchor.getBoundingClientRect();

      const pastAnchor = anchorRect.bottom <= navBottom + 2;

      if (!pastAnchor) {
        setIsPinned(false);
        setIsStickyVisible(false);
        lastY = currentY;
        directionAnchorY = currentY;
        lastDirection = null;
        return;
      }

      setIsPinned(true);

      const delta = currentY - lastY;
      if (Math.abs(delta) >= 1) {
        const dir: 'up' | 'down' = delta > 0 ? 'down' : 'up';
        if (dir !== lastDirection) {
          lastDirection = dir;
          directionAnchorY = lastY;
        }

        const travelled = Math.abs(currentY - directionAnchorY);
        if (dir === 'up' && travelled >= SHOW_UP_THRESHOLD) {
          setIsStickyVisible(true);
        } else if (dir === 'down' && travelled >= HIDE_DOWN_THRESHOLD) {
          setIsStickyVisible(false);
        }
      }

      lastY = currentY;
    };

    const onScrollOrResize = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    evaluate();

    return () => {
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const handleCategorySelect = () => {
    window.scrollTo(0, 0);
  };

  const showFloatingBar = isPinned && isStickyVisible;

  return (
    <>
      {/* In-flow Category Bar directly under Banner */}
      <nav
        ref={anchorRef}
        className={`category-nav ${isNativeApp ? 'category-nav--native' : ''}`}
        aria-label="Browse Categories"
      >
        <CategoryLinksList onSelect={handleCategorySelect} />
      </nav>

      {/* Smart Sticky Dock: slides out under the top navbar on slight scroll-up */}
      {typeof document !== 'undefined' &&
        isPinned &&
        createPortal(
          <nav
            className={`category-nav-sticky ${isNativeApp ? 'category-nav-sticky--native' : ''} ${
              showFloatingBar ? 'category-nav-sticky--visible' : ''
            }`}
            aria-label="Quick Browse Categories"
            aria-hidden={!showFloatingBar}
          >
            <CategoryLinksList onSelect={handleCategorySelect} hidden={!showFloatingBar} />
          </nav>,
          document.body,
        )}
    </>
  );
}
