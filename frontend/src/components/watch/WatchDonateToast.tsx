import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QrCode, X } from 'lucide-react';
import gcashLogo from '../../assets/gcash-logo.svg';
import paypalLogo from '../../assets/paypal-logo.svg';
import { useDonate, type DonateMethod } from '../../contexts/UIContext';
import { useReducedMotion } from '../../hooks';

interface DonateToastSlide {
  id: DonateMethod;
  label: string;
  title: string;
  subtitle: string;
  logo: string;
  themeClass: string;
  dotClass: string;
}

const DONATE_SLIDES: readonly DonateToastSlide[] = [
  {
    id: 'gcash',
    label: 'GCash / InstaPay',
    title: 'Support Vybe via GCash',
    subtitle: 'Enjoying free streaming? Help keep our servers & domains running.',
    logo: gcashLogo,
    themeClass: 'watch-donate-slide--gcash',
    dotClass: 'watch-donate-dot--gcash',
  },
  {
    id: 'paypal',
    label: 'PayPal',
    title: 'Support Vybe via PayPal',
    subtitle: 'Worldwide support — scan our PayPal QR to help keep Vybe free.',
    logo: paypalLogo,
    themeClass: 'watch-donate-slide--paypal',
    dotClass: 'watch-donate-dot--paypal',
  },
] as const;

const SLIDE_INTERVAL_MS = 3600;

/**
 * Plays a gentle two-tone Web Audio notification chime when the donation toast appears.
 */
function playDonateNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();

    const trigger = () => {
      const now = ctx.currentTime;
      const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      // Soft, crisp two-note notification chime (A5 -> E6)
      playTone(880, 0, 0.18, 0.08);
      playTone(1318.51, 0.11, 0.28, 0.075);

      window.setTimeout(() => {
        ctx.close().catch(() => {});
      }, 650);
    };

    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(trigger)
        .catch(() => {
          ctx.close().catch(() => {});
        });
    } else {
      trigger();
    }
  } catch {
    // Ignore audio errors when blocked by device/browser policy
  }
}

interface WatchDonateToastProps {
  visible: boolean;
  onDismiss: () => void;
  autoHideMs?: number;
}

/**
 * Top-anchored sliding donation banner toast matching the Home screen GCash/PayPal banner.
 * Appears only once the user starts watching and smoothly slides between GCash and PayPal.
 */
export function WatchDonateToast({
  visible,
  onDismiss,
  autoHideMs = 12000,
}: WatchDonateToastProps) {
  const { openDonate } = useDonate();
  const reducedMotion = useReducedMotion();

  const loopSlides = useMemo(() => [...DONATE_SLIDES, DONATE_SLIDES[0]], []);
  const slideCount = DONATE_SLIDES.length;

  const [slideIndex, setSlideIndex] = useState(0);
  const [animateTrack, setAnimateTrack] = useState(true);
  const [paused, setPaused] = useState(false);

  const remainingMsRef = useRef(autoHideMs);
  const startedAtRef = useRef<number>(0);
  const touchStartXRef = useRef<number | null>(null);
  const wasVisibleRef = useRef(false);

  const activeDot = slideIndex % slideCount;

  // Reset timers/carousel and play notification chime once when toast appears
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      remainingMsRef.current = autoHideMs;
      setSlideIndex(0);
      setAnimateTrack(true);
      setPaused(false);
      playDonateNotificationChime();
    }
    wasVisibleRef.current = visible;
  }, [visible, autoHideMs]);

  // Auto-dismiss countdown (pauses cleanly on hover/focus/touch)
  useEffect(() => {
    if (!visible || paused) return;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      remainingMsRef.current = 0;
      onDismiss();
    }, Math.max(0, remainingMsRef.current));

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed);
    };
  }, [visible, paused, onDismiss]);

  // Smooth right-to-left sliding carousel between GCash & PayPal
  useEffect(() => {
    if (!visible || paused || reducedMotion) return;
    const id = window.setInterval(() => {
      setAnimateTrack(true);
      setSlideIndex((prev) => (prev >= slideCount ? 1 : prev + 1));
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [visible, paused, reducedMotion, slideCount]);

  // Re-enable CSS transition on the frame after an instant clone-to-zero loop reset
  useEffect(() => {
    if (animateTrack) return;
    const raf = window.requestAnimationFrame(() => {
      setAnimateTrack(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [animateTrack]);

  if (!visible) return null;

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

  const handleOpenMethod = (method: DonateMethod) => {
    onDismiss();
    openDonate(method);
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
      setAnimateTrack(true);
      setSlideIndex((prev) => (prev >= slideCount ? 1 : prev + 1));
    } else {
      const prevIdx = (activeDot - 1 + slideCount) % slideCount;
      goToSlide(prevIdx);
    }
  };

  return (
    <div
      className="watch-donate-toast-wrap"
      role="status"
      aria-live="polite"
      aria-label="Support Vybe via GCash or PayPal"
    >
      <div
        className={`watch-donate-toast-shell ${paused ? 'watch-donate-toast-shell--paused' : ''}`}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="watch-donate-carousel">
          <div
            className={`watch-donate-track ${animateTrack ? 'watch-donate-track--animated' : ''}`}
            style={{ transform: `translate3d(-${slideIndex * 100}%, 0, 0)` }}
            onTransitionEnd={handleTrackTransitionEnd}
          >
            {loopSlides.map((slide, idx) => {
              const isClone = idx === slideCount;
              return (
                <div key={`${slide.id}-${idx}`} className="watch-donate-slide-wrap">
                  <button
                    type="button"
                    className={`watch-donate-slide ${slide.themeClass}`}
                    onClick={() => handleOpenMethod(slide.id)}
                    aria-label={`Open ${slide.label} donation QR code`}
                    tabIndex={isClone ? -1 : 0}
                  >
                    <span className="watch-donate-slide__badge" aria-hidden="true">
                      <img src={slide.logo} alt="" className="watch-donate-slide__logo" />
                    </span>

                    <span className="watch-donate-slide__copy">
                      <span className="watch-donate-slide__title">{slide.title}</span>
                      <span className="watch-donate-slide__subtitle">{slide.subtitle}</span>
                    </span>

                    <span className="watch-donate-slide__cta" aria-hidden="true">
                      <QrCode size={14} />
                      <span>Donate</span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="watch-donate-toast__close"
            onClick={onDismiss}
            aria-label="Dismiss donation banner"
            title="Dismiss"
          >
            <X size={15} />
          </button>

          <span
            className="watch-donate-toast__progress"
            style={{ animationDuration: `${autoHideMs}ms` }}
            aria-hidden="true"
          />
        </div>

        <div className="watch-donate-dots" role="tablist" aria-label="Donation banner slides">
          {DONATE_SLIDES.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              role="tab"
              aria-selected={activeDot === idx}
              aria-label={`Show ${slide.label} banner`}
              className={`watch-donate-dot ${
                activeDot === idx ? `watch-donate-dot--active ${slide.dotClass}` : ''
              }`}
              onClick={() => goToSlide(idx)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
