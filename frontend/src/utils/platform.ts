import { Capacitor } from '@capacitor/core';

/**
 * Robust detection of whether the application is running inside a native mobile wrapper
 * (Android APK via Capacitor or iOS app).
 *
 * Covers:
 * 1. Capacitor core official check: Capacitor.isNativePlatform()
 * 2. Window object fallback: window.Capacitor?.isNativePlatform?.() or getPlatform() !== 'web'
 * 3. Capacitor custom URI schemes: capacitor:// or ionic://
 * 4. Document root flags: .is-capacitor or .is-native on body/html
 */
export function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    if (Capacitor.isNativePlatform()) return true;

    const win = window as any;
    if (win.Capacitor?.isNativePlatform && win.Capacitor.isNativePlatform()) return true;
    if (win.Capacitor?.getPlatform && win.Capacitor.getPlatform() !== 'web') return true;

    if (
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'ionic:'
    ) {
      return true;
    }

    if (
      document.body?.classList.contains('is-capacitor') ||
      document.body?.classList.contains('is-native') ||
      document.documentElement?.classList.contains('is-capacitor') ||
      document.documentElement?.classList.contains('is-native')
    ) {
      return true;
    }
  } catch {
    // ignore
  }

  return false;
}

/**
 * Checks whether the current URL contains test query parameters
 * for testing the APK update dialog in development or preview mode.
 */
export function isDevUpdateTesting(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = window.location.search;
    return search.includes('testUpdate=1') || search.includes('testForceUpdate=1');
  } catch {
    return false;
  }
}

