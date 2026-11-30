import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { isNativePlatform, isDevUpdateTesting } from '../utils/platform';

export interface RemoteVersionPayload {
  status?: string;
  latest_version: string;
  latest_build: number;
  min_supported_version: string;
  min_supported_build: number;
  force_update: boolean;
  download_url: string;
  sha256?: string;
  title?: string;
  release_notes?: string[];
  file_size?: string;
  published_at?: string;
}

export interface AppUpdateState {
  isOpen: boolean;
  checking: boolean;
  hasUpdate: boolean;
  isMandatory: boolean;
  currentVersion: string;
  currentBuild: number;
  latestVersion: string;
  latestBuild: number;
  minSupportedVersion: string;
  title: string;
  releaseNotes: string[];
  downloadUrl: string;
  sha256?: string;
  fileSize?: string;
  publishedAt?: string;
  lastCheckedAt?: number;
  error?: string | null;
}

const FALLBACK_CURRENT_VERSION = '1.0.0';
const FALLBACK_CURRENT_BUILD = 1;
const CHECK_COOLDOWN_MS = 15 * 60 * 1000; // 15-minute background check throttling
const NETWORK_TIMEOUT_MS = 3500; // Fast 3.5s timeout for high speed
const DEFAULT_PROD_API_ORIGIN = 'https://vybe-k8e2.onrender.com';
const STORAGE_CACHE_KEY = 'vybe_update_cache_v1';

/**
 * Checks whether this client is eligible for APK update checking.
 * Strictly limited to native APK platform (Capacitor Android)
 * with support for dev/preview testing query parameters (?testUpdate=1).
 */
export function isAppEligibleForUpdate(): boolean {
  return isNativePlatform() || isDevUpdateTesting();
}

/**
 * Security: Validates and sanitizes the remote download URL.
 * Only allows safe relative paths (e.g. /Vybe.apk) or verified HTTPS URLs.
 * Strictly blocks javascript:, data:, file:, http:, or malformed schemes.
 */
export function sanitizeDownloadUrl(rawUrl: string, baseOrigin?: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return '/Vybe.apk';
  }

  const trimmed = rawUrl.trim();

  // Safe relative path (resolves on the app host)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const origin = baseOrigin || (typeof window !== 'undefined' ? window.location.origin : '');
    return `${origin}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // fall through to default
  }

  // Fallback to secure default relative path
  return '/Vybe.apk';
}

/**
 * Security: Strips any HTML tags or script injection vectors from remote release notes.
 */
function sanitizeNoteText(note: string): string {
  if (typeof note !== 'string') return '';
  return note.replace(/<[^>]*>?/gm, '').trim();
}

/**
 * Robust semantic version comparison.
 * Returns -1 if v1 < v2, 0 if v1 === v2, 1 if v1 > v2.
 */
export function compareSemver(v1: string, v2: string): number {
  const clean = (v: string) =>
    (v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0] // strip pre-release suffixes
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const parts1 = clean(v1);
  const parts2 = clean(v2);
  const maxLen = Math.max(parts1.length, parts2.length, 3);

  for (let i = 0; i < maxLen; i++) {
    const num1 = parts1[i] ?? 0;
    const num2 = parts2[i] ?? 0;
    if (num1 < num2) return -1;
    if (num1 > num2) return 1;
  }

  return 0;
}

/**
 * Retrieves the current installed app version and build number.
 * Uses Capacitor App.getInfo() on native devices with local fallback.
 */
export async function getAppCurrentVersion(): Promise<{ version: string; build: number }> {
  if (isNativePlatform()) {
    try {
      const info = await CapApp.getInfo();
      if (info && info.version) {
        const buildNum = parseInt(info.build, 10);
        return {
          version: info.version,
          build: Number.isNaN(buildNum) ? 1 : buildNum,
        };
      }
    } catch (err) {
      console.warn('[UpdateService] Failed to read native App.getInfo():', err);
    }
  }

  return {
    version: FALLBACK_CURRENT_VERSION,
    build: FALLBACK_CURRENT_BUILD,
  };
}

let currentState: AppUpdateState = {
  isOpen: false,
  checking: false,
  hasUpdate: false,
  isMandatory: false,
  currentVersion: FALLBACK_CURRENT_VERSION,
  currentBuild: FALLBACK_CURRENT_BUILD,
  latestVersion: FALLBACK_CURRENT_VERSION,
  latestBuild: FALLBACK_CURRENT_BUILD,
  minSupportedVersion: FALLBACK_CURRENT_VERSION,
  title: 'Update Available',
  releaseNotes: [],
  downloadUrl: '/Vybe.apk',
};

const listeners = new Set<(state: AppUpdateState) => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener({ ...currentState });
  }
}

export function subscribeAppUpdate(listener: (state: AppUpdateState) => void): () => void {
  listeners.add(listener);
  listener({ ...currentState });
  return () => {
    listeners.delete(listener);
  };
}

export function getAppUpdateState(): AppUpdateState {
  return { ...currentState };
}

/**
 * Resolves update endpoint candidates in priority order.
 * Prioritizes static CDN endpoints for instant speed and infinite scalability.
 */
function getEndpointCandidates(): string[] {
  const isNative = isNativePlatform();
  const envApi = ((import.meta as any).env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const candidates: string[] = [];

  if (envApi) {
    candidates.push(`${envApi}/api/v1/app/version`);
  }

  if (isNative) {
    // 1. Production edge static JSON (cached by CDN, ultra-fast & scalable)
    candidates.push(`${DEFAULT_PROD_API_ORIGIN}/version.json`);
    // 2. Production API endpoint
    candidates.push(`${DEFAULT_PROD_API_ORIGIN}/api/v1/app/version`);
  } else {
    candidates.push('/version.json');
    candidates.push('/api/v1/app/version');
  }

  return candidates;
}

/**
 * Fetches remote version metadata with timeout, caching, and multi-endpoint fallback.
 */
async function fetchRemoteVersion(): Promise<RemoteVersionPayload | null> {
  const candidates = getEndpointCandidates();

  for (const endpoint of candidates) {
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);

      const res = await fetch(endpoint, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      window.clearTimeout(timeout);

      if (res.ok) {
        const data = (await res.json()) as RemoteVersionPayload;
        if (data && data.latest_version) {
          return data;
        }
      }
    } catch {
      // Continue to next candidate
    }
  }

  return null;
}

/**
 * Reads persistent update cache from storage to avoid redundant network hits.
 */
function getCachedCheck(): { timestamp: number; payload: RemoteVersionPayload } | null {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function setCachedCheck(payload: RemoteVersionPayload) {
  try {
    localStorage.setItem(
      STORAGE_CACHE_KEY,
      JSON.stringify({ timestamp: Date.now(), payload }),
    );
  } catch {
    // ignore
  }
}

/**
 * Checks for updates and triggers the modal if a new version is detected.
 * Strictly operates on APK only.
 * @param forceCheck If true, bypasses throttle cooldown (e.g. manual user action)
 */
export async function checkForAppUpdates(forceCheck = false): Promise<AppUpdateState> {
  // 1. Strict APK-only gate: Web users never check or display update popups
  if (!isAppEligibleForUpdate()) {
    return currentState;
  }

  // 2. Developer/QA testing support via URL query
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('testForceUpdate') === '1') {
      currentState = {
        ...currentState,
        isOpen: true,
        hasUpdate: true,
        isMandatory: true,
        currentVersion: '1.0.0',
        latestVersion: '1.2.0',
        latestBuild: 3,
        minSupportedVersion: '1.1.0',
        title: 'Critical Update Required',
        releaseNotes: [
          'Mandatory security & streaming protocol upgrade',
          'Fast high-definition streaming playback',
          'Enhanced Smart Sticky navigation & category hubs',
        ],
        downloadUrl: '/Vybe.apk',
        fileSize: '1.8 MB',
      };
      notifyListeners();
      return currentState;
    }

    if (params.get('testUpdate') === '1') {
      currentState = {
        ...currentState,
        isOpen: true,
        hasUpdate: true,
        isMandatory: false,
        currentVersion: '1.0.0',
        latestVersion: '1.1.0',
        latestBuild: 2,
        minSupportedVersion: '1.0.0',
        title: 'Vybe 1.1.0 Available',
        releaseNotes: [
          'Smart Sticky category navigation',
          'New Series, K-Drama, Anime, Pinoy hubs',
          'Performance optimizations & bug fixes',
        ],
        downloadUrl: '/Vybe.apk',
        fileSize: '1.8 MB',
      };
      notifyListeners();
      return currentState;
    }
  }

  const now = Date.now();

  // 3. Fast Cache Evaluation: If recently checked and no update was found, return immediately
  if (!forceCheck) {
    const cached = getCachedCheck();
    if (cached && now - cached.timestamp < CHECK_COOLDOWN_MS) {
      if (!currentState.hasUpdate) {
        return currentState;
      }
    }
  }

  currentState = { ...currentState, checking: true, error: null };
  notifyListeners();

  try {
    const current = await getAppCurrentVersion();
    const remote = await fetchRemoteVersion();

    if (!remote) {
      currentState = {
        ...currentState,
        checking: false,
        currentVersion: current.version,
        currentBuild: current.build,
        lastCheckedAt: now,
      };
      notifyListeners();
      return currentState;
    }

    // Cache successful fetch
    setCachedCheck(remote);

    const versionDiff = compareSemver(current.version, remote.latest_version);
    const hasNewerVersion = versionDiff < 0;
    const hasNewerBuild = current.build < remote.latest_build;
    const hasUpdate = hasNewerVersion || hasNewerBuild;

    // Determine mandatory force update condition:
    // 1. Explicit global force_update flag
    // 2. Current version is strictly below min_supported_version
    // 3. Current build is strictly below min_supported_build
    const belowMinVersion = compareSemver(current.version, remote.min_supported_version) < 0;
    const belowMinBuild = current.build < remote.min_supported_build;
    const isMandatory = remote.force_update || belowMinVersion || belowMinBuild;

    // Security: Validate and sanitize download URL and release notes
    const sanitizedUrl = sanitizeDownloadUrl(remote.download_url);
    const safeNotes = (remote.release_notes || []).map(sanitizeNoteText).filter(Boolean);

    currentState = {
      isOpen: hasUpdate,
      checking: false,
      hasUpdate,
      isMandatory,
      currentVersion: current.version,
      currentBuild: current.build,
      latestVersion: remote.latest_version,
      latestBuild: remote.latest_build,
      minSupportedVersion: remote.min_supported_version,
      title: remote.title || (isMandatory ? 'Required Update' : `Vybe ${remote.latest_version} Available`),
      releaseNotes: safeNotes,
      downloadUrl: sanitizedUrl,
      sha256: remote.sha256,
      fileSize: remote.file_size || '1.8 MB',
      publishedAt: remote.published_at,
      lastCheckedAt: now,
      error: null,
    };

    notifyListeners();
    return currentState;
  } catch (err: any) {
    currentState = {
      ...currentState,
      checking: false,
      lastCheckedAt: now,
      error: err?.message || 'Failed to check for updates',
    };
    notifyListeners();
    return currentState;
  }
}

/**
 * Dismisses the update modal (strictly blocked if update is mandatory).
 */
export function dismissAppUpdate(): boolean {
  if (currentState.isMandatory) {
    return false;
  }

  currentState = {
    ...currentState,
    isOpen: false,
  };
  notifyListeners();
  return true;
}

/**
 * Opens the download link for the update.
 * In native Capacitor APK, uses Browser plugin or native system download handler.
 */
export async function downloadAppUpdate(): Promise<void> {
  const url = sanitizeDownloadUrl(currentState.downloadUrl);

  if (isNativePlatform()) {
    try {
      await Browser.open({ url });
      return;
    } catch {
      // Fallback to window.open
    }
  }

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Initializes automatic background update checks.
 * Completely noop on web platforms to preserve 0% CPU and 0 bytes network overhead.
 */
export function initAutomaticUpdateChecker(): () => void {
  // 1. Strict APK-only gate: Web users never run background update intervals
  if (!isAppEligibleForUpdate()) {
    return () => {};
  }

  // 2. Initial check on startup after short delay for smooth UI launch
  const timer = window.setTimeout(() => {
    void checkForAppUpdates(false);
  }, 1800);

  // 3. Native app resume listener (checks when user returns to APK)
  let resumeHandle: { remove: () => void } | null = null;
  if (isNativePlatform()) {
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void checkForAppUpdates(false);
      }
    })
      .then((handle) => {
        resumeHandle = handle;
      })
      .catch(() => {});
  }

  return () => {
    window.clearTimeout(timer);
    resumeHandle?.remove();
  };
}
