import { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { isNativePlatform } from '../utils/platform';
import { Download, Heart, QrCode, X } from 'lucide-react';
import gcashLogo from '../assets/gcash-logo.svg';
import gcashQr from '../assets/gcash-qr.jpg';
import paypalLogo from '../assets/paypal-logo.svg';
import paypalQr from '../assets/paypal-qr.png';
import vybeLogo from '../assets/vybe-logo.png';
import { useDonate, type DonateMethod } from '../contexts/UIContext';
import { useToast } from '../contexts/ToastContext';
import { useLockBodyScroll, useReducedMotion } from '../hooks';
import { APK_DOWNLOAD_URL, APK_VERSION, trackApkDownload } from '../services/realtimeMonitorService';
import './banner.css';

interface DonationMethodConfig {
  id: DonateMethod;
  label: string;
  title: string;
  subtitle: string;
  logo: string;
  qr: string;
  downloadName: string;
  themeClass: string;
}

const DONATION_METHODS: readonly DonationMethodConfig[] = [
  {
    id: 'gcash',
    label: 'GCash / InstaPay',
    title: 'Support Vybe via GCash',
    subtitle: 'Enjoying free streaming? Help keep our servers & domains running.',
    logo: gcashLogo,
    qr: gcashQr,
    downloadName: 'Vybe-GCash-QR.jpg',
    themeClass: 'gcash-banner--gcash',
  },
  {
    id: 'paypal',
    label: 'PayPal',
    title: 'Support Vybe via PayPal',
    subtitle: 'Worldwide support — scan our PayPal QR to help keep Vybe free.',
    logo: paypalLogo,
    qr: paypalQr,
    downloadName: 'Vybe-PayPal-QR.png',
    themeClass: 'gcash-banner--paypal',
  },
];

type CarouselSlide =
  | {
      kind: 'donate';
      id: DonateMethod;
      label: string;
      title: string;
      subtitle: string;
      logo: string;
      ctaLabel: string;
      themeClass: string;
      dotClass: string;
    }
  | {
      kind: 'apk';
      id: 'apk';
      label: string;
      title: string;
      subtitle: string;
      logo: string;
      href: string;
      downloadName: string;
      ctaLabel: string;
      themeClass: string;
      dotClass: string;
    };

const APK_SLIDE: CarouselSlide = {
  kind: 'apk',
  id: 'apk',
  label: 'Android App',
  title: `Download Vybe Android App v${APK_VERSION}`,
  subtitle: 'Get the latest APK for fullscreen playback, redesigned watch view & popup protection.',
  logo: vybeLogo,
  href: APK_DOWNLOAD_URL,
  downloadName: 'Vybe.apk',
  ctaLabel: 'Get APK',
  themeClass: 'gcash-banner--apk',
  dotClass: 'gcash-banner-dot--apk',
};

const AUTO_SLIDE_MS = 4200;

interface BannerProps {
  variant?: 'default' | 'footer';
}

export function Banner({ variant = 'default' }: BannerProps) {
  const isNativeApp = isNativePlatform();

  // Completely hide footer banner in native APK
  if (variant === 'footer' && isNativeApp) {
    return null;
  }

  return <BannerContent variant={variant} isNativeApp={isNativeApp} />;
}

function BannerContent({
  variant,
  isNativeApp,
}: {
  variant: 'default' | 'footer';
  isNativeApp: boolean;
}) {
  const { openDonate } = useDonate();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();

  const slides = useMemo<CarouselSlide[]>(() => {
    const donateSlides: CarouselSlide[] = DONATION_METHODS.map((method) => ({
      kind: 'donate',
      id: method.id,
      label: method.label,
      title: method.title,
      subtitle: method.subtitle,
      logo: method.logo,
      ctaLabel: 'Donate',
      themeClass: method.themeClass,
      dotClass: `gcash-banner-dot--${method.id}`,
    }));
    // In native Android APK, hide the banner for "Get APK" or "Download APK"
    if (isNativeApp) {
      return donateSlides;
    }
    return [...donateSlides, APK_SLIDE];
  }, [isNativeApp]);

  // Append a clone of the first slide so the carousel loops seamlessly right-to-left.
  const loopSlides = useMemo(() => [...slides, slides[0]], [slides]);
  const slideCount = slides.length;

  const [slideIndex, setSlideIndex] = useState(0);
  const [animateTrack, setAnimateTrack] = useState(true);
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const activeDot = slideIndex % slideCount;

  // Auto-slide smoothly from right to left.
  useEffect(() => {
    if (paused || reducedMotion) return;
    const id = window.setInterval(() => {
      setAnimateTrack(true);
      setSlideIndex((prev) => (prev >= slideCount ? 1 : prev + 1));
    }, AUTO_SLIDE_MS);
    return () => window.clearInterval(id);
  }, [paused, reducedMotion, slideCount]);

  // Re-enable CSS transition on the frame after an instant clone-to-zero reset.
  useEffect(() => {
    if (animateTrack) return;
    const raf = window.requestAnimationFrame(() => {
      setAnimateTrack(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [animateTrack]);

  const handleTrackTransitionEnd = () => {
    if (slideIndex === slideCount) {
      setAnimateTrack(false);
      setSlideIndex(0);
    }
  };

  const goToSlide = (index: number) => {
    setAnimateTrack(true);
    setSlideIndex(index);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setPaused(true);
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    setPaused(false);
    if (startX === null) return;

    const endX = e.changedTouches[0]?.clientX ?? startX;
    const delta = endX - startX;
    if (Math.abs(delta) < 36) return;

    if (delta < 0) {
      // Swipe left -> next slide (moves right-to-left)
      setAnimateTrack(true);
      setSlideIndex((prev) => (prev >= slideCount ? 1 : prev + 1));
    } else {
      // Swipe right -> previous slide
      const prevIdx = (activeDot - 1 + slideCount) % slideCount;
      goToSlide(prevIdx);
    }
  };

  return (
    <section
      className={`gcash-banner-wrap ${variant === 'footer' ? 'gcash-banner-wrap--footer' : ''}`}
      aria-label="Vybe promotions and support"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="gcash-banner-carousel">
        <div
          className={`gcash-banner-track ${animateTrack ? 'gcash-banner-track--animated' : ''}`}
          style={{ transform: `translate3d(-${slideIndex * 100}%, 0, 0)` }}
          onTransitionEnd={handleTrackTransitionEnd}
        >
          {loopSlides.map((slide, idx) => {
            const isClone = idx === slideCount;
            const innerContent = (
              <>
                <span
                  className={`gcash-banner__badge ${slide.kind === 'apk' ? 'gcash-banner__badge--apk' : ''}`}
                  aria-hidden="true"
                >
                  <img
                    src={slide.logo}
                    alt=""
                    className={`gcash-banner__logo ${slide.kind === 'apk' ? 'gcash-banner__logo--apk' : ''}`}
                  />
                </span>

                <span className="gcash-banner__copy">
                  <span className="gcash-banner__title">{slide.title}</span>
                  <span className="gcash-banner__subtitle">{slide.subtitle}</span>
                </span>

                <span className="gcash-banner__cta" aria-hidden="true">
                  {slide.kind === 'apk' ? <Download size={14} /> : <QrCode size={14} />}
                  <span>{slide.ctaLabel}</span>
                </span>
              </>
            );

            return (
              <div key={`${slide.id}-${idx}`} className="gcash-banner-slide">
                {slide.kind === 'apk' ? (
                  <a
                    href={slide.href}
                    download={slide.downloadName}
                    className={`gcash-banner ${slide.themeClass}`}
                    aria-label="Download Vybe Android APK"
                    tabIndex={isClone ? -1 : 0}
                    onClick={() => {
                      trackApkDownload(variant === 'footer' ? 'footer' : 'direct');
                      showToast(`Downloading Vybe Android app v${APK_VERSION} (Vybe.apk)…`, {
                        icon: 'check',
                      });
                    }}
                  >
                    {innerContent}
                  </a>
                ) : (
                  <button
                    type="button"
                    className={`gcash-banner ${slide.themeClass}`}
                    onClick={() => openDonate(slide.id)}
                    aria-label={`Open ${slide.label} donation QR code`}
                    tabIndex={isClone ? -1 : 0}
                  >
                    {innerContent}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="gcash-banner-dots" role="tablist" aria-label="Banner slides">
        {slides.map((slide, idx) => (
          <button
            key={slide.id}
            type="button"
            role="tab"
            aria-selected={activeDot === idx}
            aria-label={`Show ${slide.label} banner`}
            className={`gcash-banner-dot ${
              activeDot === idx ? `gcash-banner-dot--active ${slide.dotClass}` : ''
            }`}
            onClick={() => goToSlide(idx)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Shared Donation QR Modal displaying both GCash and PayPal QR codes side-by-side.
 * Mounted once inside AppLayout so both the HeroBanner and Footer carousels open it.
 */
export function DonateModal() {
  const { donateOpen, donateMethod, openDonate, closeDonate } = useDonate();
  const { showToast } = useToast();
  const [zoomedMethod, setZoomedMethod] = useState<DonateMethod | null>(null);

  useLockBodyScroll(donateOpen);

  // Support #gcash, #paypal, and #donate URL hashes directly.
  useEffect(() => {
    const checkHash = () => {
      const hash = window.location.hash.replace(/^#/, '').toLowerCase();
      if (hash === 'gcash' || hash === 'donate') {
        openDonate('gcash');
      } else if (hash === 'paypal') {
        openDonate('paypal');
      }
    };

    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [openDonate]);

  useEffect(() => {
    if (!donateOpen) {
      setZoomedMethod(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomedMethod) {
          setZoomedMethod(null);
        } else {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [donateOpen, zoomedMethod]);

  const handleClose = () => {
    setZoomedMethod(null);
    closeDonate();
    const hash = window.location.hash.replace(/^#/, '').toLowerCase();
    if (hash === 'gcash' || hash === 'paypal' || hash === 'donate') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  if (!donateOpen) return null;

  const displayedMethods = zoomedMethod
    ? DONATION_METHODS.filter((method) => method.id === zoomedMethod)
    : DONATION_METHODS;

  return (
    <div className="donate-modal-overlay" onClick={handleClose}>
      <div
        className={`donate-modal ${zoomedMethod ? 'donate-modal--zoomed' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Support Vybe"
      >
        <div className="donate-modal__header">
          <div className="donate-modal__title">
            <span className="donate-modal__brand-stack" aria-hidden="true">
              <img src={gcashLogo} alt="" className="donate-modal__mini-logo" />
              <img src={paypalLogo} alt="" className="donate-modal__mini-logo" />
            </span>
            <span>Support Vybe</span>
          </div>

          <button
            type="button"
            className="donate-modal__close"
            onClick={handleClose}
            aria-label="Close donation dialog"
          >
            <X size={16} />
          </button>
        </div>

        <p className="donate-modal__desc">
          Enjoying free &amp; ad-free streaming? Scan or save either QR code below to support server &amp; domain maintenance.
        </p>

        <div className={`donate-modal__grid ${zoomedMethod ? 'donate-modal__grid--single' : ''}`}>
          {displayedMethods.map((method) => {
            const isHighlighted = !zoomedMethod && donateMethod === method.id;
            const isZoomed = zoomedMethod === method.id;
            return (
              <div
                key={method.id}
                className={`donate-modal__card donate-modal__card--${method.id} ${
                  isHighlighted ? 'donate-modal__card--active' : ''
                }`}
              >
                <div className="donate-modal__card-head">
                  <span className="donate-modal__card-badge" aria-hidden="true">
                    <img src={method.logo} alt="" className="donate-modal__card-logo" />
                  </span>
                  <span className="donate-modal__card-name">{method.label}</span>
                </div>

                <button
                  type="button"
                  className="donate-modal__qr-btn"
                  onClick={() => setZoomedMethod(isZoomed ? null : method.id)}
                  aria-label={isZoomed ? 'Show both QR codes' : `Enlarge ${method.label} QR code`}
                  title={isZoomed ? 'Tap to show both QRs' : 'Tap to enlarge QR'}
                >
                  <img
                    src={method.qr}
                    alt={`${method.label} QR Code`}
                    className={`donate-modal__qr-img ${isZoomed ? 'donate-modal__qr-img--zoomed' : ''}`}
                  />
                </button>

                <div className="donate-modal__card-actions">
                  <a
                    href={method.qr}
                    download={method.downloadName}
                    className={`donate-modal__save-btn donate-modal__save-btn--${method.id}`}
                    onClick={() => showToast(`Saving ${method.label} QR code…`, { icon: 'check' })}
                  >
                    <Download size={13} aria-hidden="true" />
                    <span>Save QR</span>
                  </a>

                  {isZoomed && (
                    <button
                      type="button"
                      className="donate-modal__back-btn"
                      onClick={() => setZoomedMethod(null)}
                    >
                      Show Both
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="donate-modal__thanks">
          <Heart size={14} fill="#1972F9" color="#1972F9" aria-hidden="true" />
          <span>Thank you for supporting Vybe!</span>
        </div>
      </div>
    </div>
  );
}
