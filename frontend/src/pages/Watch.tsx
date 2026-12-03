import React, { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Capacitor, SystemBars, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { useCatalog } from '../contexts/CatalogContext';
import { useLibrary } from '../contexts/ProfileContext';
import { useLikeToggle, useListToggle, usePlayTitle } from '../hooks';
import { getVidlinkUrl } from '../utils/tmdb';
import { fetchTitleById } from '../services/tmdbService';
import { similar } from '../services/catalogService';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { ShareRecommendModal } from '../components/ShareRecommendModal';
import {
  WatchHeader,
  WatchPlayerStage,
  WatchEpisodesPanel,
  WatchDetailsSection,
  WatchDonateToast,
} from '../components/watch';
import { Info, ListVideo, MessageSquare } from 'lucide-react';
import { reportWatchingActivity, clearWatchingActivity } from '../services/realtimeMonitorService';
import type { Episode, Season, Title } from '../types';
import './watch.css';

const GlobalChat = lazy(() =>
  import('../components/GlobalChat').then((m) => ({ default: m.GlobalChat })),
);

function parseEpisodeKey(raw?: string | null): { season: number; episode: number } | null {
  if (!raw) return null;
  const match = raw.match(/s(\d+)e(\d+)/i);
  if (!match) return null;
  const season = parseInt(match[1], 10);
  const episode = parseInt(match[2], 10);
  if (!Number.isFinite(season) || !Number.isFinite(episode) || season < 1 || episode < 1) {
    return null;
  }
  return { season, episode };
}

function parsePositiveInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 1) return Math.floor(val);
  if (typeof val === 'string') {
    const n = parseInt(val.trim(), 10);
    if (Number.isFinite(n) && n >= 1) return n;
  }
  return null;
}

function isVidlinkOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && (host === 'vidlink.pro' || host.endsWith('.vidlink.pro'));
  } catch {
    return false;
  }
}

type MobileWatchTab = 'episodes' | 'chat' | 'info';

export function Watch() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { titles, getTitle } = useCatalog();
  const { getProgress, saveProgress, isInList, isLiked } = useLibrary();
  const toggleList = useListToggle();
  const toggleLike = useLikeToggle();
  const playTitle = usePlayTitle();

  const cachedTitle = id ? getTitle(id) : null;
  const [title, setTitle] = useState<Title | null>(cachedTitle || null);
  const [loadingTitle, setLoadingTitle] = useState(!cachedTitle);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [donateToastOpen, setDonateToastOpen] = useState(false);
  const donateToastShownRef = useRef(false);
  const donateFallbackTimerRef = useRef<number | null>(null);

  const epParam = searchParams.get('ep');

  const containerRef = useRef<HTMLDivElement>(null);
  const centerPaneRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const isFullscreenRef = useRef(false);
  const getTitleRef = useRef(getTitle);
  getTitleRef.current = getTitle;
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const iframeMountedAtRef = useRef<number>(Date.now());
  const lastMediaDataEpRef = useRef<string | null>(null);
  const playerClockRef = useRef<{
    titleId: string;
    season: number;
    episode: number;
    position: number;
    duration: number;
  } | null>(null);

  const isNative = Capacitor.isNativePlatform();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeTarget, setIframeTarget] = useState<{
    titleId: string;
    season: number;
    episode: number;
  } | null>(null);
  const [theaterMode, setTheaterMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vybe_watch_theater') === 'true';
    } catch {
      return false;
    }
  });
  const [chatOpen, setChatOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vybe_watch_chat_open') !== 'false';
    } catch {
      return true;
    }
  });
  const [mobileTab, setMobileTab] = useState<MobileWatchTab>('episodes');

  // Sync cached title and fetch complete details whenever route title id changes
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const immediate = getTitleRef.current(id) || null;
    setTitle(immediate);
    setLoadingTitle(!immediate);
    setIframeTarget(null);
    iframeMountedAtRef.current = Date.now();
    lastMediaDataEpRef.current = null;
    playerClockRef.current = null;
    donateToastShownRef.current = false;
    setDonateToastOpen(false);
    setMobileTab(immediate?.type === 'movie' ? 'chat' : 'episodes');
    if (donateFallbackTimerRef.current !== null) {
      window.clearTimeout(donateFallbackTimerRef.current);
      donateFallbackTimerRef.current = null;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    centerPaneRef.current?.scrollTo({ top: 0, behavior: 'auto' });

    fetchTitleById(id)
      .then((full) => {
        if (!cancelled && full) {
          setTitle(full);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingTitle(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Seasons and episodes calculation for TV shows
  const seasons: Season[] =
    title?.type === 'series'
      ? title.seasons && title.seasons.length > 0
        ? title.seasons
        : [
            {
              number: 1,
              episodes: Array.from({ length: 8 }).map((_, idx) => ({
                id: `${title?.id || 'series'}-s1e${idx + 1}`,
                season: 1,
                number: idx + 1,
                name: `Episode ${idx + 1}`,
                synopsis: `Season 1, Episode ${idx + 1} of ${title?.name || 'Series'}.`,
                duration: 50,
                still: title?.backdrop || '',
                videoUrl: '',
              })),
            },
          ]
      : [];

  const allEpisodes: Episode[] = seasons.flatMap((s: Season) => s.episodes);
  const savedProgress = title ? getProgress(title.id) : undefined;
  const parsedEpParam = parseEpisodeKey(epParam);
  const parsedSavedEp = parseEpisodeKey(savedProgress?.episodeId);

  // Active episode determination (matches exact ID or parsed SxEy so URL/player sync never drops back to S1E1)
  const activeEpisode =
    (epParam
      ? allEpisodes.find(
          (e) =>
            e.id === epParam ||
            (parsedEpParam !== null &&
              e.season === parsedEpParam.season &&
              e.number === parsedEpParam.episode),
        )
      : undefined) ||
    (!epParam && savedProgress?.episodeId
      ? allEpisodes.find(
          (e) =>
            e.id === savedProgress.episodeId ||
            (parsedSavedEp !== null &&
              e.season === parsedSavedEp.season &&
              e.number === parsedSavedEp.episode),
        )
      : undefined) ||
    allEpisodes[0];

  // Extract season and episode numbers safely
  const currentSeason =
    parsedEpParam?.season ?? activeEpisode?.season ?? parsedSavedEp?.season ?? 1;
  const currentEpisodeNum =
    parsedEpParam?.episode ?? activeEpisode?.number ?? parsedSavedEp?.episode ?? 1;

  // Viewing season state for browsing seasons inside the episodes panel
  const [viewingSeason, setViewingSeason] = useState<number>(currentSeason);

  // Always snap the sidebar season view to the active playing season whenever the active episode changes
  useEffect(() => {
    if (currentSeason) {
      setViewingSeason(currentSeason);
    }
  }, [currentSeason, currentEpisodeNum, title?.id]);

  const activeIndex = allEpisodes.findIndex(
    (e) => e.season === currentSeason && e.number === currentEpisodeNum,
  );
  const prevEpisode = activeIndex > 0 ? allEpisodes[activeIndex - 1] : null;
  const nextEpisode =
    activeIndex >= 0 && activeIndex < allEpisodes.length - 1 ? allEpisodes[activeIndex + 1] : null;

  // Keep latest values in refs for VidLink Pro postMessage synchronization
  const syncStateRef = useRef({
    title,
    id,
    currentSeason,
    currentEpisodeNum,
    allEpisodes,
    searchParams,
    iframeTarget,
  });
  syncStateRef.current = {
    title,
    id,
    currentSeason,
    currentEpisodeNum,
    allEpisodes,
    searchParams,
    iframeTarget,
  };

  const triggerDonateToastOnce = useCallback(() => {
    if (donateToastShownRef.current || isFullscreenRef.current) return;
    donateToastShownRef.current = true;
    if (donateFallbackTimerRef.current !== null) {
      window.clearTimeout(donateFallbackTimerRef.current);
      donateFallbackTimerRef.current = null;
    }
    setDonateToastOpen(true);
  }, []);

  const dismissDonateToast = useCallback(() => {
    setDonateToastOpen(false);
  }, []);

  const handleIframeLoad = useCallback(() => {
    if (donateToastShownRef.current) return;
    if (donateFallbackTimerRef.current !== null) {
      window.clearTimeout(donateFallbackTimerRef.current);
    }
    // Fallback if player doesn't emit a 'play' postMessage event after autoplay starts
    donateFallbackTimerRef.current = window.setTimeout(() => {
      donateFallbackTimerRef.current = null;
      triggerDonateToastOnce();
    }, 4500);
  }, [triggerDonateToastOnce]);

  useEffect(() => {
    return () => {
      if (donateFallbackTimerRef.current !== null) {
        window.clearTimeout(donateFallbackTimerRef.current);
        donateFallbackTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isFullscreen) {
      setDonateToastOpen(false);
    }
  }, [isFullscreen]);

  // Keep default mobile tab valid once full title metadata resolves
  useEffect(() => {
    if (!title) return;
    if (title.type === 'movie' && mobileTab === 'episodes') {
      setMobileTab('chat');
    }
  }, [title?.type, mobileTab]);

  // Listen to VidLink Pro postMessage events (PLAYER_EVENT & MEDIA_DATA) so clicking
  // Next Episode or switching episodes inside the embedded player immediately activates
  // the matching Season & Episode in Vybe without reloading the iframe.
  useEffect(() => {
    const handlePlayerMessage = (event: MessageEvent) => {
      if (!isVidlinkOrigin(event.origin)) return;
      let payload: any = event.data;
      if (typeof payload === 'string' && payload.trim().startsWith('{')) {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;

      const {
        title: activeTitle,
        id: routeId,
        currentSeason: curSeason,
        currentEpisodeNum: curEp,
        allEpisodes: eps,
        searchParams: curSearchParams,
        iframeTarget: curIframeTarget,
      } = syncStateRef.current;

      if (!activeTitle) return;

      let activeTmdbId = activeTitle.tmdbId;
      if (!activeTmdbId && routeId) {
        const parts = routeId.split('-');
        activeTmdbId = parseInt(parts[1] || parts[0], 10);
      }

      let reportedSeason: number | null = null;
      let reportedEpisode: number | null = null;
      let reportedPos: number | null = null;
      let reportedDur: number | null = null;
      let isFromMediaData = false;

      if (payload.type === 'PLAYER_EVENT' && payload.data && typeof payload.data === 'object') {
        const d = payload.data as Record<string, unknown>;
        const msgTmdb = parsePositiveInt(d.tmdbId);
        if (msgTmdb && activeTmdbId && msgTmdb !== activeTmdbId) return;

        const evtName = typeof d.event === 'string' ? d.event.toLowerCase() : '';
        reportedSeason = parsePositiveInt(d.season);
        reportedEpisode = parsePositiveInt(d.episode);
        if (typeof d.currentTime === 'number' && Number.isFinite(d.currentTime)) {
          reportedPos = Math.max(0, Math.round(d.currentTime));
        }
        if (typeof d.duration === 'number' && Number.isFinite(d.duration) && d.duration > 0) {
          reportedDur = Math.round(d.duration);
        }

        if (evtName === 'play' || (evtName === 'timeupdate' && (reportedPos ?? 0) > 0)) {
          triggerDonateToastOnce();
        }
      } else if (payload.type === 'MEDIA_DATA' && payload.data && typeof payload.data === 'object') {
        isFromMediaData = true;
        const dataMap = payload.data as Record<string, unknown>;
        const key = activeTmdbId ? String(activeTmdbId) : '';
        const entry = (
          (key && dataMap[key] && typeof dataMap[key] === 'object' ? dataMap[key] : null) ||
          (parsePositiveInt(dataMap.id) === activeTmdbId ? dataMap : null)
        ) as Record<string, unknown> | null;

        if (!entry) return;

        reportedSeason = parsePositiveInt(entry.last_season_watched);
        reportedEpisode = parsePositiveInt(entry.last_episode_watched);

        const prog = entry.progress as Record<string, unknown> | undefined;
        if (prog && typeof prog === 'object') {
          if (typeof prog.watched === 'number' && Number.isFinite(prog.watched)) {
            reportedPos = Math.max(0, Math.round(prog.watched));
          }
          if (typeof prog.duration === 'number' && Number.isFinite(prog.duration) && prog.duration > 0) {
            reportedDur = Math.round(prog.duration);
          }
        }
      } else {
        return;
      }

      // Sync real playback timestamp into progress tracker when provided
      if (reportedPos !== null && reportedDur !== null && reportedDur > 0) {
        playerClockRef.current = {
          titleId: activeTitle.id,
          season: reportedSeason ?? curSeason,
          episode: reportedEpisode ?? curEp,
          position: reportedPos,
          duration: reportedDur,
        };
      }

      if (activeTitle.type !== 'series' || reportedSeason === null || reportedEpisode === null) {
        return;
      }

      const reportedKey = `${reportedSeason}:${reportedEpisode}`;
      if (isFromMediaData) {
        const prevMediaKey = lastMediaDataEpRef.current;
        lastMediaDataEpRef.current = reportedKey;
        const msSinceMount = Date.now() - iframeMountedAtRef.current;
        // Ignore stale cached MEDIA_DATA emitted right as a freshly chosen episode mounts
        if (prevMediaKey === null && msSinceMount < 1800 && reportedKey !== `${curSeason}:${curEp}`) {
          return;
        }
      }

      if (reportedSeason === curSeason && reportedEpisode === curEp) {
        return;
      }

      // Lock iframeTarget to the currently loaded iframe URL so updating ?ep= does NOT reload the running player
      if (!curIframeTarget || curIframeTarget.titleId !== activeTitle.id) {
        setIframeTarget({
          titleId: activeTitle.id,
          season: curSeason,
          episode: curEp,
        });
      }

      const matchedEpisode = eps.find(
        (e) => e.season === reportedSeason && e.number === reportedEpisode,
      );
      const nextEpId = matchedEpisode?.id || `${activeTitle.id}-s${reportedSeason}e${reportedEpisode}`;

      setViewingSeason(reportedSeason);
      const nextParams = new URLSearchParams(curSearchParams);
      nextParams.set('ep', nextEpId);
      setSearchParams(nextParams, { replace: true });
    };

    window.addEventListener('message', handlePlayerMessage);
    return () => {
      window.removeEventListener('message', handlePlayerMessage);
    };
  }, [setSearchParams, triggerDonateToastOnce]);

  // Episodes of the currently viewed season
  const currentSeasonEpisodes =
    seasons.find((s) => s.number === viewingSeason)?.episodes ||
    seasons[0]?.episodes ||
    allEpisodes;

  // Related titles for "More Like This"
  const similarTitles = useMemo(() => {
    if (!title) return [];
    const matched = similar(titles, title, 8);
    if (matched.length >= 4) return matched;

    const seen = new Set([title.id, ...matched.map((t) => t.id)]);
    const extras = titles
      .filter((t) => t.id && !seen.has(t.id) && t.type === title.type)
      .slice(0, 8 - matched.length);
    return [...matched, ...extras];
  }, [titles, title]);

  const enterNativeFullscreen = useCallback(async () => {
    isFullscreenRef.current = true;
    setIsFullscreen(true);
    try {
      const current = await ScreenOrientation.orientation();
      const target =
        current.type === 'landscape-secondary' ? 'landscape-secondary' : 'landscape';
      await ScreenOrientation.lock({ orientation: target });
    } catch {
      await ScreenOrientation.lock({ orientation: 'landscape' }).catch(() => {});
    }
    await SystemBars.hide().catch(() => {});
  }, []);

  const exitNativeFullscreen = useCallback(async () => {
    isFullscreenRef.current = false;
    setIsFullscreen(false);
    await ScreenOrientation.unlock().catch(() => {});
    await SystemBars.show().catch(() => {});
  }, []);

  // Sync fullscreen state with document fullscreenchange (web) or hardware Back exit (native)
  useEffect(() => {
    if (isNative) {
      const handleExitFullscreen = () => {
        if (isFullscreenRef.current) {
          void exitNativeFullscreen();
        }
      };
      window.addEventListener('vybe:exit-fullscreen', handleExitFullscreen);
      return () => {
        window.removeEventListener('vybe:exit-fullscreen', handleExitFullscreen);
      };
    }

    const handleFullscreenChange = () => {
      const active = !!document.fullscreenElement;
      isFullscreenRef.current = active;
      setIsFullscreen(active);
      if (!active) {
        try {
          if ('orientation' in screen && 'unlock' in (screen.orientation as any)) {
            (screen.orientation as any).unlock();
          }
        } catch {}
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [isNative, exitNativeFullscreen]);

  // Restore orientation lock & system bars whenever leaving the Watch page
  useEffect(() => {
    return () => {
      if (isNative) {
        isFullscreenRef.current = false;
        ScreenOrientation.unlock().catch(() => {});
        SystemBars.show().catch(() => {});
      }
    };
  }, [isNative]);

  // Clear live watching presence when leaving /watch cleanly
  const activeTitleIdRef = useRef<string | undefined>(id);
  activeTitleIdRef.current = title?.id || id;
  useEffect(() => {
    return () => {
      clearWatchingActivity(activeTitleIdRef.current);
    };
  }, [id]);

  // Track and save progress (30s DB persistence + live telemetry sync + unmount/background flush)
  useEffect(() => {
    if (!title) return;
    const existing = getProgress(title.id);
    let currentPos = existing?.position && existing.position > 60 ? existing.position : 300;
    const runtimeMinutes =
      (title.type === 'series' ? activeEpisode?.duration : undefined) ||
      title.runtime ||
      (title.type === 'series' ? 48 : 115);
    const dur = Math.max(60, runtimeMinutes * 60);
    const episodeId =
      activeEpisode?.id ||
      (title.type === 'series'
        ? `${title.id}-s${currentSeason}e${currentEpisodeNum}`
        : existing?.episodeId);
    const startedAt = new Date().toISOString();
    let lastTickAt = Date.now();
    let tickCount = 0;

    const getEffectiveClock = () => {
      const live = playerClockRef.current;
      if (
        live &&
        live.titleId === title.id &&
        (title.type === 'movie' ||
          (live.season === currentSeason && live.episode === currentEpisodeNum))
      ) {
        return { position: live.position, duration: Math.max(60, live.duration) };
      }
      return { position: currentPos, duration: dur };
    };

    const pushLiveWatching = () => {
      const clock = getEffectiveClock();
      reportWatchingActivity({
        titleId: title.id,
        titleName: title.name,
        titleType: title.type,
        poster: title.poster || title.backdrop || '',
        season: title.type === 'series' ? currentSeason : undefined,
        episode: title.type === 'series' ? currentEpisodeNum : undefined,
        episodeName: title.type === 'series' ? activeEpisode?.name : undefined,
        positionSec: clock.position,
        durationSec: clock.duration,
        startedAt,
      });
    };

    const flush = (advanceElapsed: boolean) => {
      if (advanceElapsed) {
        const elapsedSec = Math.max(0, Math.round((Date.now() - lastTickAt) / 1000));
        lastTickAt = Date.now();
        currentPos = Math.min(dur, currentPos + elapsedSec);
      }
      const clock = getEffectiveClock();
      saveProgressRef.current({
        titleId: title.id,
        episodeId:
          episodeId ||
          (title.type === 'series' ? `${title.id}-s${currentSeason}e${currentEpisodeNum}` : undefined),
        position: clock.position,
        duration: clock.duration,
      });
      pushLiveWatching();
    };

    // Initial save + live broadcast
    flush(false);

    // Advance progress every 15s locally/live store; flush DB every 30s
    const timer = window.setInterval(() => {
      lastTickAt = Date.now();
      currentPos = Math.min(dur, currentPos + 15);
      tickCount += 1;
      if (tickCount % 2 === 0) {
        flush(false);
      } else {
        pushLiveWatching();
      }
    }, 15000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush(true);
      } else {
        lastTickAt = Date.now();
        pushLiveWatching();
      }
    };
    const handlePageHide = () => flush(true);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('vybe:app-exit', handlePageHide);

    let disposed = false;
    let appStateHandle: PluginListenerHandle | null = null;
    if (isNative) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (disposed) return;
        if (!isActive) {
          flush(true);
        } else {
          lastTickAt = Date.now();
          pushLiveWatching();
        }
      })
        .then((handle) => {
          if (disposed) {
            void handle.remove();
          } else {
            appStateHandle = handle;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('vybe:app-exit', handlePageHide);
      if (appStateHandle) {
        void appStateHandle.remove();
        appStateHandle = null;
      }
      if (document.visibilityState !== 'hidden') {
        const elapsedSec = Math.max(0, Math.round((Date.now() - lastTickAt) / 1000));
        currentPos = Math.min(dur, currentPos + elapsedSec);
      }
      const clock = getEffectiveClock();
      saveProgressRef.current({
        titleId: title.id,
        episodeId,
        position: clock.position,
        duration: clock.duration,
      });
    };
  }, [title?.id, activeEpisode?.id, currentSeason, currentEpisodeNum, isNative]);

  // Fullscreen toggle: expands the video stage on Web, or locks landscape + hides system bars on APK
  const toggleFullscreen = () => {
    if (isNative) {
      if (isFullscreenRef.current) {
        void exitNativeFullscreen();
      } else {
        void enterNativeFullscreen();
      }
      return;
    }

    const target = stageRef.current || containerRef.current;
    if (!target) return;
    if (!document.fullscreenElement) {
      target.requestFullscreen().catch(() => {});
      try {
        if ('orientation' in screen && 'lock' in (screen.orientation as any)) {
          (screen.orientation as any).lock('landscape').catch(() => {});
        }
      } catch {}
      isFullscreenRef.current = true;
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      try {
        if ('orientation' in screen && 'unlock' in (screen.orientation as any)) {
          (screen.orientation as any).unlock();
        }
      } catch {}
      isFullscreenRef.current = false;
      setIsFullscreen(false);
    }
  };

  const toggleTheaterMode = () => {
    setTheaterMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('vybe_watch_theater', String(next));
      } catch {}
      return next;
    });
  };

  const toggleChatOpen = () => {
    // On mobile/tablet tabbed view, clicking Chat in the action strip switches directly to/from the Chat tab
    if (window.innerWidth <= 1024) {
      const fallbackTab: MobileWatchTab = title?.type === 'series' ? 'episodes' : 'info';
      if (mobileTab === 'chat' && chatOpen) {
        setMobileTab(fallbackTab);
      } else {
        setChatOpen(true);
        setMobileTab('chat');
        try {
          window.localStorage.setItem('vybe_watch_chat_open', 'true');
        } catch {}
      }
      return;
    }

    setChatOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('vybe_watch_chat_open', String(next));
      } catch {}
      return next;
    });
  };

  const handleCloseChat = () => {
    if (window.innerWidth <= 1024) {
      setMobileTab(title?.type === 'series' ? 'episodes' : 'info');
      return;
    }
    setChatOpen(false);
    try {
      window.localStorage.setItem('vybe_watch_chat_open', 'false');
    } catch {}
  };

  const handleSelectMobileTab = (tab: MobileWatchTab) => {
    if (tab === 'chat' && !chatOpen) {
      setChatOpen(true);
      try {
        window.localStorage.setItem('vybe_watch_chat_open', 'true');
      } catch {}
    }
    setMobileTab(tab);
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  const handleSelectEpisode = (ep: Episode) => {
    iframeMountedAtRef.current = Date.now();
    lastMediaDataEpRef.current = null;
    if (title) {
      setIframeTarget({ titleId: title.id, season: ep.season, episode: ep.number });
    }
    setViewingSeason(ep.season);
    const params = new URLSearchParams(searchParams);
    params.set('ep', ep.id);
    setSearchParams(params, { replace: true });
    setIframeKey((prev) => prev + 1);
    if (window.innerWidth <= 1024) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      centerPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handlePrevEpisode = () => {
    if (prevEpisode) {
      handleSelectEpisode(prevEpisode);
    }
  };

  const handleNextEpisode = () => {
    if (nextEpisode) {
      handleSelectEpisode(nextEpisode);
    }
  };

  if (loadingTitle && !title) {
    return (
      <div className="watch-loading-screen" aria-label="Loading title stream" role="status">
        <LoadingSkeleton type="watch" />
      </div>
    );
  }

  if (!title) {
    return (
      <div className="watch-not-found">
        <h2>Title not found</h2>
        <button type="button" className="btn btn--play" onClick={() => navigate('/')}>
          Go to Home
        </button>
      </div>
    );
  }

  // Parse TMDB ID
  let tmdbId = title.tmdbId;
  if (!tmdbId && id) {
    const parts = id.split('-');
    tmdbId = parseInt(parts[1] || parts[0], 10);
  }
  if (!tmdbId) tmdbId = 157336; // Fallback to Interstellar

  let autoplayNextPref = true;
  try {
    autoplayNextPref = window.localStorage.getItem('vybe_autoplay_next') !== 'false';
  } catch {
    autoplayNextPref = true;
  }

  // Build VidLink PRO embed URL (uses iframeTarget when synced from player events so playback isn't interrupted)
  const iframeSeason =
    iframeTarget && iframeTarget.titleId === title.id ? iframeTarget.season : currentSeason;
  const iframeEpisode =
    iframeTarget && iframeTarget.titleId === title.id ? iframeTarget.episode : currentEpisodeNum;

  const embedUrl = getVidlinkUrl(tmdbId, title.type, iframeSeason, iframeEpisode, {
    primaryColor: 'e50914',
    secondaryColor: '141414',
    iconColor: 'ffffff',
    icons: 'vid',
    autoplay: true,
    nextbutton: autoplayNextPref,
  });

  const hasEpisodesSidebar = title.type === 'series' && seasons.length > 0;
  const hasSidebars = hasEpisodesSidebar || chatOpen;
  const effectiveMobileTab: MobileWatchTab =
    mobileTab === 'episodes' && !hasEpisodesSidebar ? 'chat' : mobileTab;
  const layoutClass = theaterMode
    ? 'watch-main--cinema'
    : hasEpisodesSidebar && chatOpen
      ? 'watch-main--both-sidebars'
      : hasEpisodesSidebar
        ? 'watch-main--left-sidebar'
        : chatOpen
          ? 'watch-main--right-sidebar'
          : 'watch-main--cinema';

  return (
    <div
      ref={containerRef}
      data-fullscreen={isFullscreen ? 'true' : undefined}
      className={`watch-container ${theaterMode ? 'watch-container--theater' : ''} ${
        isFullscreen ? 'watch-container--fullscreen' : ''
      }`}
    >
      {/* Top Donation Toast (GCash & PayPal — appears only once playback starts) */}
      <WatchDonateToast
        visible={donateToastOpen && !isFullscreen}
        onDismiss={dismissDonateToast}
      />

      {/* 1. Compact Header Above the Player */}
      <WatchHeader
        title={title}
        currentSeason={currentSeason}
        currentEpisodeNum={currentEpisodeNum}
        activeEpisode={activeEpisode}
        inList={isInList(title.id)}
        liked={isLiked(title.id)}
        onBack={handleBack}
        onToggleList={() => toggleList(title)}
        onToggleLike={() => toggleLike(title)}
        onShare={() => setShareModalOpen(true)}
      />

      {/* Main Responsive Watch Layout: Left Episodes | Center Player & Details | Right Global Chat */}
      <main
        className={`watch-main ${layoutClass}`}
        data-mobile-tab={effectiveMobileTab}
      >
        {/* Mobile / APK Tab Switcher (hidden on desktop > 1024px) */}
        <div className="watch-mobile-tabs" role="tablist" aria-label="Watch sections">
          {hasEpisodesSidebar && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMobileTab === 'episodes'}
              className={`watch-mobile-tab ${effectiveMobileTab === 'episodes' ? 'active' : ''}`}
              onClick={() => handleSelectMobileTab('episodes')}
            >
              <ListVideo size={15} aria-hidden="true" />
              <span>Episodes</span>
              <span className="watch-mobile-tab__count">{currentSeasonEpisodes.length}</span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={effectiveMobileTab === 'chat'}
            className={`watch-mobile-tab ${effectiveMobileTab === 'chat' ? 'active' : ''}`}
            onClick={() => handleSelectMobileTab('chat')}
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span>Global Chat</span>
            <span className="watch-mobile-tab__live" aria-hidden="true" />
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={effectiveMobileTab === 'info'}
            className={`watch-mobile-tab ${effectiveMobileTab === 'info' ? 'active' : ''}`}
            onClick={() => handleSelectMobileTab('info')}
          >
            <Info size={15} aria-hidden="true" />
            <span>About &amp; More</span>
          </button>
        </div>

        {/* 3. Season & Episodes Panel (Left Side of Player on Desktop, Tab Panel on Mobile/APK) */}
        {hasEpisodesSidebar && (
          <WatchEpisodesPanel
            seasons={seasons}
            viewingSeason={viewingSeason}
            currentSeason={currentSeason}
            currentEpisodeNum={currentEpisodeNum}
            episodes={currentSeasonEpisodes}
            onChangeSeason={setViewingSeason}
            onSelectEpisode={handleSelectEpisode}
          />
        )}

        {/* Center Independent Scroll Container: 16:9 Player Stage + Details */}
        <div ref={centerPaneRef} className="watch-center-pane">
          {/* 2. 16:9 Video Stage + Integrated Cinema Player Control Bar */}
          <WatchPlayerStage
            title={title}
            embedUrl={embedUrl}
            iframeKey={iframeKey}
            iframeRef={iframeRef}
            stageRef={stageRef}
            prevEpisode={prevEpisode}
            nextEpisode={nextEpisode}
            isFullscreen={isFullscreen}
            isNativeFullscreen={isNative && isFullscreen}
            theaterMode={theaterMode}
            chatOpen={chatOpen}
            hasSidebars={hasSidebars}
            onPrevEpisode={handlePrevEpisode}
            onNextEpisode={handleNextEpisode}
            onToggleTheater={toggleTheaterMode}
            onToggleChat={toggleChatOpen}
            onToggleFullscreen={toggleFullscreen}
            onIframeLoad={handleIframeLoad}
          />

          {/* 4. Title Info & More Like This */}
          <WatchDetailsSection
            title={title}
            similarTitles={similarTitles}
            isInList={isInList}
            onToggleListTitle={toggleList}
            onSelectTitle={(nextTitle) => playTitle(nextTitle)}
          />
        </div>

        {/* Embedded Global Chat Window (Independent Right Container on Desktop, Tab Panel on Mobile/APK) */}
        {(chatOpen || effectiveMobileTab === 'chat') && (
          <div className="watch-chat-panel">
            <Suspense
              fallback={
                <div className="watch-chat-loading" role="status" aria-label="Loading Global Chat">
                  <div className="spinner spinner--sm" />
                  <span>Loading Global Chat…</span>
                </div>
              }
            >
              <GlobalChat
                embedded
                onClose={handleCloseChat}
                onSelectTitle={(nextId) => navigate(`/watch/${nextId}`)}
              />
            </Suspense>
          </div>
        )}
      </main>

      <ShareRecommendModal
        title={title}
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
      />
    </div>
  );
}
