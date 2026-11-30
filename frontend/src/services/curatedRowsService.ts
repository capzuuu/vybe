import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { Title, TitleFont } from '../types';
import type { ChatSharedRecommendation } from './chatRecommendationService';
import { CATEGORY_HUBS, type CategoryHubKey } from './categoryHubConfig';
import {
  discoverTMDB,
  fetchTitleById,
  getKoreanMovies,
  getNowPlayingMovies,
  getOnTheAirTV,
  getPopularKDramas,
  getTopRatedKDramas,
} from './tmdbService';

export type CuratedPageScope = 'home' | 'movies' | 'tv' | 'kdrama' | CategoryHubKey;

export interface CuratedLoadContext {
  getTitle: (id: string) => Title | undefined;
}

export interface CuratedRowDefinition {
  id: string;
  title: string;
  isPoster?: boolean;
  /** Skipped when viewing under a Kids profile. */
  adultOnly?: boolean;
  /** Minimum titles desired before falling back to already-seen items. */
  minItems?: number;
  load: (ctx: CuratedLoadContext) => Promise<Title[]>;
}

const FONTS: TitleFont[] = ['bebas', 'anton', 'cinzel', 'orbitron', 'playfair', 'righteous'];
const CHAT_MENTIONS_TTL_MS = 2 * 60 * 1000;
const ROW_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedChatMentions {
  timestamp: number;
  recs: ChatSharedRecommendation[];
}

let cachedChatMentions: CachedChatMentions | null = null;
const rowResultCache = new Map<string, { timestamp: number; titles: Title[] }>();

/**
 * Interleaves multiple title lists evenly while strictly de-duplicating by id.
 */
export function interleaveUniqueTitles(lists: Title[][], limit = 18): Title[] {
  const seen = new Set<string>();
  const out: Title[] = [];
  const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0);

  for (let i = 0; i < maxLen && out.length < limit; i += 1) {
    for (const list of lists) {
      const item = list[i];
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Picks unseen titles first to prevent repetitive posters across adjacent rows,
 * only falling back to previously seen items if needed to keep the row full.
 */
export function dedupeRowAgainstSeen(
  rawTitles: Title[],
  seenIds: Set<string>,
  minCount = 6,
  limit = 18,
): Title[] {
  const uniqueInRow: Title[] = [];
  const rowIds = new Set<string>();

  for (const item of rawTitles) {
    if (!item?.id || rowIds.has(item.id)) continue;
    rowIds.add(item.id);
    uniqueInRow.push(item);
  }

  const fresh = uniqueInRow.filter((t) => !seenIds.has(t.id));
  const selected: Title[] = fresh.slice(0, limit);

  if (selected.length < minCount) {
    for (const item of uniqueInRow) {
      if (selected.length >= Math.min(minCount, uniqueInRow.length)) break;
      if (!selected.some((s) => s.id === item.id)) {
        selected.push(item);
      }
    }
  }

  for (const item of selected) {
    seenIds.add(item.id);
  }

  return selected;
}

function stubFromChatRec(rec: ChatSharedRecommendation): Title {
  const parts = rec.id.split('-');
  const parsedTmdbId = parts.length >= 2 ? parseInt(parts[1], 10) : NaN;
  const tmdbId = Number.isFinite(parsedTmdbId) ? parsedTmdbId : undefined;
  const poster =
    rec.poster || 'https://images.unsplash.com/photo-1594909122845-11baa439b7bf?w=500&q=80';
  const isKorean = Boolean(
    rec.reason?.startsWith('K-Drama') || rec.reason?.startsWith('K-Movie'),
  );
  const genreTokens = rec.reason
    ? rec.reason
        .split('·')
        .map((s) => s.trim())
        .filter(Boolean)
    : [rec.type === 'series' ? 'TV Show' : 'Movie'];

  return {
    id: rec.id,
    tmdbId,
    type: rec.type === 'series' ? 'series' : 'movie',
    name: rec.name,
    tagline: '',
    synopsis: '',
    year: rec.year || new Date().getFullYear(),
    maturity: '13+',
    maturityReasons: [],
    genres: genreTokens,
    moods: ['Popular'],
    cast: [],
    creators: [],
    writers: [],
    language: isKorean ? 'KO' : 'EN',
    audio: ['English [Original]'],
    subtitles: ['English'],
    match: Math.min(99, Math.max(80, Math.round((rec.rating || 7.5) * 10))),
    rating: rec.rating || 7.5,
    popularity: 90,
    trend: 100,
    quality: '4K',
    backdrop: poster,
    poster,
    videoUrl: '',
    trailerStart: 0,
    trailers: [],
    original: false,
    featured: false,
    recentlyAdded: true,
    newEpisodes: rec.type === 'series',
    addedAt: new Date().toISOString(),
    font: FONTS[(tmdbId || rec.name.length) % FONTS.length],
    accent: '#e50914',
  };
}

async function fetchRecentChatMentionRecs(): Promise<ChatSharedRecommendation[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  if (
    cachedChatMentions &&
    Date.now() - cachedChatMentions.timestamp < CHAT_MENTIONS_TTL_MS
  ) {
    return cachedChatMentions.recs;
  }

  try {
    const { data, error } = await supabase
      .from('global_chat_messages')
      .select('recommendation')
      .not('recommendation', 'is', null)
      .order('created_at', { ascending: false })
      .limit(40);

    if (error || !Array.isArray(data)) return [];

    const seen = new Set<string>();
    const recs: ChatSharedRecommendation[] = [];
    for (const row of data as { recommendation: ChatSharedRecommendation | null }[]) {
      const rec = row.recommendation;
      if (!rec?.id || !rec?.name || seen.has(rec.id)) continue;
      seen.add(rec.id);
      recs.push(rec);
      if (recs.length >= 18) break;
    }

    cachedChatMentions = { timestamp: Date.now(), recs };
    return recs;
  } catch {
    return [];
  }
}

async function fetchChatMentionedTitles(
  scope: CuratedPageScope,
  ctx: CuratedLoadContext,
): Promise<Title[]> {
  const recs = await fetchRecentChatMentionRecs();
  if (recs.length === 0) return [];

  const filtered = recs.filter((rec) => {
    const reason = (rec.reason || '').toLowerCase();
    if (scope === 'home') return true;
    if (scope === 'movies') return rec.type === 'movie';
    if (scope === 'tv') return rec.type === 'series';
    if (scope === 'kdrama') {
      return reason.startsWith('k-drama') || reason.startsWith('k-movie');
    }
    if (scope === 'anime') return reason.includes('animation') || reason.includes('anime');
    if (scope === 'horror') return reason.includes('horror');
    if (scope === 'kids') return reason.includes('family') || reason.includes('animation');
    if (scope === 'docs') return reason.includes('documentary');
    if (scope === 'pinoy') return reason.includes('pinoy') || reason.includes('filipino');
    if (scope === 'cdrama') return reason.includes('c-drama') || reason.includes('chinese');
    return true;
  });

  if (filtered.length === 0) return [];

  const resolved = await Promise.all(
    filtered.slice(0, 12).map(async (rec) => {
      const existing = ctx.getTitle(rec.id);
      if (existing) return existing;
      try {
        const fetched = await fetchTitleById(rec.id);
        if (fetched) return fetched;
      } catch {
        // Fall back to lightweight stub from stored chat payload
      }
      return stubFromChatRec(rec);
    }),
  );

  return resolved;
}

type TimeBucket = 'late-night' | 'weekend' | 'daytime' | 'evening';

function getCurrentTimeBucket(): TimeBucket {
  const now = new Date();
  const hour = now.getHours();
  const day = now.getDay(); // 0 = Sun, 5 = Fri, 6 = Sat

  if (hour >= 22 || hour < 5) return 'late-night';
  if (day === 0 || day === 6 || (day === 5 && hour >= 17)) return 'weekend';
  if (hour >= 18) return 'evening';
  return 'daytime';
}

function buildTimeOfDayRow(scope: CuratedPageScope): CuratedRowDefinition {
  const bucket = getCurrentTimeBucket();

  if (scope === 'movies') {
    if (bucket === 'late-night') {
      return {
        id: 'movies-time-late-night',
        title: 'Late-Night Thrills & Chills',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27|53',
            sort_by: 'popularity.desc',
            'vote_average.gte': '6.4',
            'vote_count.gte': '200',
            page: '1',
          }),
      };
    }
    if (bucket === 'weekend') {
      return {
        id: 'movies-time-weekend',
        title: 'Weekend Blockbuster Marathon',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '28|12|878',
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.0',
            'vote_count.gte': '500',
            page: '2',
          }),
      };
    }
    if (bucket === 'evening') {
      return {
        id: 'movies-time-evening',
        title: "Tonight's Feature Presentations",
        load: () =>
          discoverTMDB('movie', {
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.2',
            'vote_count.gte': '400',
            page: '2',
          }),
      };
    }
    return {
      id: 'movies-time-daytime',
      title: 'Feel-Good Daytime Watches',
      load: () =>
        discoverTMDB('movie', {
          with_genres: '35|12|10751',
          sort_by: 'popularity.desc',
          'vote_average.gte': '6.8',
          'vote_count.gte': '250',
        }),
    };
  }

  if (scope === 'tv') {
    if (bucket === 'late-night') {
      return {
        id: 'tv-time-late-night',
        title: 'Late-Night Mystery & Dark Series',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '9648|80',
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.2',
            'vote_count.gte': '120',
          }),
      };
    }
    if (bucket === 'weekend') {
      return {
        id: 'tv-time-weekend',
        title: 'Weekend Binge-Watch Series',
        load: () =>
          discoverTMDB('tv', {
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.6',
            'vote_count.gte': '350',
            page: '2',
          }),
      };
    }
    if (bucket === 'evening') {
      return {
        id: 'tv-time-evening',
        title: 'Prime-Time Must-Watch Series',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '18|10759|10765',
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.4',
            'vote_count.gte': '200',
          }),
      };
    }
    return {
      id: 'tv-time-daytime',
      title: 'Light & Fun Daytime Series',
      load: () =>
        discoverTMDB('tv', {
          with_genres: '35|16|10751',
          sort_by: 'popularity.desc',
          'vote_average.gte': '7.0',
          'vote_count.gte': '120',
        }),
    };
  }

  if (scope === 'kdrama') {
    if (bucket === 'late-night') {
      return {
        id: 'kdrama-time-late-night',
        title: 'Late-Night Dark & Suspense K-Dramas',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '9648|80',
            sort_by: 'popularity.desc',
            page: '2',
          }),
      };
    }
    if (bucket === 'weekend') {
      return {
        id: 'kdrama-time-weekend',
        title: 'Weekend K-Drama Binge',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            sort_by: 'vote_average.desc',
            'vote_count.gte': '100',
            page: '2',
          }),
      };
    }
    if (bucket === 'evening') {
      return {
        id: 'kdrama-time-evening',
        title: 'Prime-Time K-Drama Hits',
        load: () => getPopularKDramas(2),
      };
    }
    return {
      id: 'kdrama-time-daytime',
      title: 'Sweet & Feel-Good K-Dramas',
      load: () =>
        discoverTMDB('tv', {
          with_original_language: 'ko',
          with_genres: '35',
          sort_by: 'popularity.desc',
        }),
    };
  }

  // Home scope
  if (bucket === 'late-night') {
    return {
      id: 'home-time-late-night',
      title: 'Late-Night Thrills',
      adultOnly: true,
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '27|53',
            sort_by: 'popularity.desc',
            'vote_average.gte': '6.5',
            'vote_count.gte': '200',
          }),
          discoverTMDB('tv', {
            with_genres: '9648|80',
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.2',
            'vote_count.gte': '120',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    };
  }

  if (bucket === 'weekend') {
    return {
      id: 'home-time-weekend',
      title: 'Weekend Binge Picks',
      load: async () => {
        const [t, m] = await Promise.all([
          discoverTMDB('tv', {
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.6',
            'vote_count.gte': '300',
            page: '2',
          }),
          discoverTMDB('movie', {
            with_genres: '28|12|878',
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.2',
            'vote_count.gte': '400',
          }),
        ]);
        return interleaveUniqueTitles([t, m], 18);
      },
    };
  }

  if (bucket === 'evening') {
    return {
      id: 'home-time-evening',
      title: "Tonight's Prime-Time Picks",
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.2',
            'vote_count.gte': '350',
            page: '2',
          }),
          discoverTMDB('tv', {
            sort_by: 'popularity.desc',
            'vote_average.gte': '7.5',
            'vote_count.gte': '250',
            page: '2',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    };
  }

  return {
    id: 'home-time-daytime',
    title: 'Feel-Good Daytime Picks',
    load: async () => {
      const [m, t] = await Promise.all([
        discoverTMDB('movie', {
          with_genres: '35|12|10751',
          sort_by: 'popularity.desc',
          'vote_average.gte': '6.8',
          'vote_count.gte': '200',
        }),
        discoverTMDB('tv', {
          with_genres: '35|16',
          sort_by: 'popularity.desc',
          'vote_average.gte': '7.2',
          'vote_count.gte': '100',
        }),
      ]);
      return interleaveUniqueTitles([m, t], 18);
    },
  };
}

export function getCuratedRowsForScope(scope: CuratedPageScope): CuratedRowDefinition[] {
  if (scope in CATEGORY_HUBS) {
    const hub = CATEGORY_HUBS[scope as CategoryHubKey];
    const hubChatRow: CuratedRowDefinition = {
      id: `${scope}-chat-mentions`,
      title: hub.chatRowTitle,
      minItems: 1,
      load: (ctx) => fetchChatMentionedTitles(scope, ctx),
    };
    return [
      hubChatRow,
      ...hub.curatedRows.map((row) => ({
        id: row.id,
        title: row.title,
        isPoster: row.isPoster,
        adultOnly: row.adultOnly,
        load: () => row.load(),
      })),
    ];
  }

  const chatRow: CuratedRowDefinition = {
    id: `${scope}-chat-mentions`,
    title:
      scope === 'movies'
        ? 'Movies Mentioned in Global Chat'
        : scope === 'tv'
          ? 'Series Mentioned in Global Chat'
          : scope === 'kdrama'
            ? 'K-Dramas Mentioned in Global Chat'
            : 'Mentioned in Global Chat',
    minItems: 1,
    load: (ctx) => fetchChatMentionedTitles(scope, ctx),
  };

  const timeRow = buildTimeOfDayRow(scope);

  if (scope === 'movies') {
    return [
      chatRow,
      timeRow,
      {
        id: 'movies-now-playing',
        title: 'In Theaters & Just Dropped',
        load: () => getNowPlayingMovies(),
      },
      {
        id: 'movies-under-2h',
        title: 'Watch in Under 2 Hours',
        load: () =>
          discoverTMDB('movie', {
            'with_runtime.gte': '70',
            'with_runtime.lte': '105',
            'vote_average.gte': '6.8',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-hidden-gems',
        title: 'Hidden Gem Movies',
        load: () =>
          discoverTMDB('movie', {
            'vote_average.gte': '7.7',
            'vote_count.gte': '120',
            'vote_count.lte': '1500',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'movies-critically-acclaimed',
        title: 'Critically Acclaimed (8.0+ Rated)',
        load: () =>
          discoverTMDB('movie', {
            'vote_average.gte': '8.0',
            'vote_count.gte': '900',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'movies-thrillers',
        title: 'Mind-Bending Thrillers & Mystery',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '53|9648',
            'vote_average.gte': '6.8',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-horror',
        title: 'Late-Night Horror',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27',
            'vote_average.gte': '6.0',
            'vote_count.gte': '200',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-scifi',
        title: 'Sci-Fi & Dystopian Worlds',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '878',
            'vote_average.gte': '6.6',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-action',
        title: 'Action & Explosive Blockbusters',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '28',
            'vote_average.gte': '6.5',
            'vote_count.gte': '350',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-romance',
        title: 'Heart-Fluttering Romance & Date Night',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '10749',
            'vote_average.gte': '6.7',
            'vote_count.gte': '200',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-crime',
        title: 'Crime, Heists & Cartels',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '80',
            'vote_average.gte': '7.0',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-asian-pinoy',
        title: 'Asian & Pinoy Cinema Spotlight',
        load: async () => {
          const [ph, ko, ja] = await Promise.all([
            discoverTMDB('movie', {
              with_original_language: 'tl',
              sort_by: 'popularity.desc',
            }),
            getKoreanMovies(),
            discoverTMDB('movie', {
              with_original_language: 'ja',
              without_genres: '16',
              sort_by: 'popularity.desc',
            }),
          ]);
          return interleaveUniqueTitles([ph, ko, ja], 18);
        },
      },
      {
        id: 'movies-anime',
        title: 'Anime Movies',
        isPoster: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_count.gte': '120',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-comedy',
        title: 'Comedies to Lift Your Mood',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '35',
            'vote_average.gte': '6.5',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-decade-classics',
        title: '90s & 2000s Nostalgia Classics',
        load: () =>
          discoverTMDB('movie', {
            'primary_release_date.gte': '1990-01-01',
            'primary_release_date.lte': '2009-12-31',
            'vote_average.gte': '7.6',
            'vote_count.gte': '1200',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-family-animation',
        title: 'Family & Animated Favorites',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16|10751',
            'vote_average.gte': '6.8',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'movies-documentary',
        title: 'Documentaries & True Stories',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '99',
            'vote_count.gte': '80',
            sort_by: 'popularity.desc',
          }),
      },
    ];
  }

  if (scope === 'tv') {
    return [
      chatRow,
      timeRow,
      {
        id: 'tv-binge-worthy',
        title: 'Binge-Worthy Series',
        load: () =>
          discoverTMDB('tv', {
            'vote_average.gte': '8.0',
            'vote_count.gte': '600',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'tv-trending-kdrama',
        title: 'Trending K-Dramas',
        load: () => getPopularKDramas(1),
      },
      {
        id: 'tv-on-the-air',
        title: 'Airing Right Now',
        load: () => getOnTheAirTV(),
      },
      {
        id: 'tv-hidden-gems',
        title: 'Hidden Gem Series',
        load: () =>
          discoverTMDB('tv', {
            'vote_average.gte': '7.9',
            'vote_count.gte': '70',
            'vote_count.lte': '750',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'tv-critically-acclaimed',
        title: 'Critically Acclaimed (8.0+ Rated)',
        load: () =>
          discoverTMDB('tv', {
            'vote_average.gte': '8.2',
            'vote_count.gte': '350',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-mystery-thrillers',
        title: 'Mind-Bending Mystery & Thrillers',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '9648',
            'vote_average.gte': '7.0',
            'vote_count.gte': '120',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-scifi-fantasy',
        title: 'Sci-Fi & Dystopian Worlds',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '10765',
            'vote_average.gte': '7.0',
            'vote_count.gte': '180',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-crime',
        title: 'Crime, Heists & Cartels',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '80',
            'vote_average.gte': '7.2',
            'vote_count.gte': '180',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-anime',
        title: 'Real Anime Picks',
        isPoster: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-action-adventure',
        title: 'Action & Adventure Series',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '10759',
            'vote_average.gte': '7.0',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-comedy',
        title: 'Sitcoms & Feel-Good Comedies',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '35',
            'vote_average.gte': '7.0',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-asian-pinoy',
        title: 'Asian & Pinoy Series Spotlight',
        load: async () => {
          const [ph, ko, ja] = await Promise.all([
            discoverTMDB('tv', {
              with_original_language: 'tl',
              sort_by: 'popularity.desc',
            }),
            getTopRatedKDramas(),
            discoverTMDB('tv', {
              with_original_language: 'ja',
              without_genres: '16',
              sort_by: 'popularity.desc',
            }),
          ]);
          return interleaveUniqueTitles([ph, ko, ja], 18);
        },
      },
      {
        id: 'tv-drama',
        title: 'Gripping Drama Series',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '18',
            'vote_average.gte': '7.4',
            'vote_count.gte': '220',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-decade-classics',
        title: '90s & 2000s Classic Series',
        load: () =>
          discoverTMDB('tv', {
            'first_air_date.gte': '1990-01-01',
            'first_air_date.lte': '2009-12-31',
            'vote_average.gte': '7.7',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'tv-docuseries',
        title: 'Docuseries & True Stories',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '99',
            'vote_count.gte': '50',
            sort_by: 'popularity.desc',
          }),
      },
    ];
  }

  if (scope === 'kdrama') {
    return [
      chatRow,
      timeRow,
      {
        id: 'kdrama-binge-8plus',
        title: 'Critically Acclaimed K-Dramas (8.0+ Rated)',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            'vote_average.gte': '8.0',
            'vote_count.gte': '100',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'kdrama-hidden-gems',
        title: 'Hidden Gem K-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            'vote_average.gte': '7.8',
            'vote_count.gte': '25',
            'vote_count.lte': '220',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'kdrama-just-dropped',
        title: 'Just Dropped & New K-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            'first_air_date.gte': '2024-01-01',
            'vote_count.gte': '12',
            sort_by: 'first_air_date.desc',
          }),
      },
      {
        id: 'kdrama-action-revenge',
        title: 'Action, Revenge & High-Stakes K-Dramas',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '10759',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-scifi-fantasy',
        title: 'Sci-Fi, Fantasy & Supernatural K-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '10765',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-crime-mystery',
        title: 'Crime, Legal & Mind-Bending Mysteries',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '80|9648',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-romcom',
        title: 'Laugh-Out-Loud K-Comedy & Rom-Coms',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '35',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-horror-thriller-films',
        title: 'Korean Horror & Survival Thrillers',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'ko',
            with_genres: '27|53',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-under-2h-movies',
        title: 'Korean Movies Under 2 Hours',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'ko',
            'with_runtime.gte': '70',
            'with_runtime.lte': '110',
            'vote_average.gte': '6.8',
            'vote_count.gte': '60',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-decade-classics',
        title: '2010s Iconic K-Drama Classics',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'ko',
            'first_air_date.gte': '2010-01-01',
            'first_air_date.lte': '2019-12-31',
            'vote_average.gte': '7.8',
            'vote_count.gte': '80',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kdrama-more-fan-favorites',
        title: 'More Fan-Favorite K-Dramas',
        isPoster: true,
        load: async () => {
          const [p2, p3] = await Promise.all([getPopularKDramas(2), getPopularKDramas(3)]);
          return interleaveUniqueTitles([p2, p3], 18);
        },
      },
    ];
  }

  // Default: Home scope (all recommended categories across Movies, Series, K-Drama, Anime, Pinoy/Asian)
  return [
    chatRow,
    timeRow,
    {
      id: 'home-trending-kdrama',
      title: 'Trending K-Dramas',
      load: () => getPopularKDramas(1),
    },
    {
      id: 'home-binge-series',
      title: 'Binge-Worthy Series',
      load: () =>
        discoverTMDB('tv', {
          'vote_average.gte': '8.0',
          'vote_count.gte': '600',
          sort_by: 'vote_average.desc',
        }),
    },
    {
      id: 'home-hidden-gems',
      title: 'Hidden Gems',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            'vote_average.gte': '7.7',
            'vote_count.gte': '120',
            'vote_count.lte': '1500',
            sort_by: 'vote_average.desc',
          }),
          discoverTMDB('tv', {
            'vote_average.gte': '7.9',
            'vote_count.gte': '70',
            'vote_count.lte': '750',
            sort_by: 'vote_average.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-thrillers-mystery',
      title: 'Mind-Bending Thrillers & Mystery',
      adultOnly: true,
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '53|9648',
            'vote_average.gte': '6.8',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '9648',
            'vote_average.gte': '7.0',
            'vote_count.gte': '120',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-under-2h',
      title: 'Watch in Under 2 Hours',
      load: () =>
        discoverTMDB('movie', {
          'with_runtime.gte': '70',
          'with_runtime.lte': '105',
          'vote_average.gte': '6.8',
          'vote_count.gte': '300',
          sort_by: 'popularity.desc',
        }),
    },
    {
      id: 'home-critically-acclaimed',
      title: 'Critically Acclaimed (8.0+ Rated)',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            'vote_average.gte': '8.0',
            'vote_count.gte': '900',
            sort_by: 'vote_average.desc',
          }),
          discoverTMDB('tv', {
            'vote_average.gte': '8.2',
            'vote_count.gte': '350',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-in-theaters',
      title: 'In Theaters & Just Dropped',
      load: async () => {
        const [m, t] = await Promise.all([getNowPlayingMovies(), getOnTheAirTV()]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-horror',
      title: 'Late-Night Horror',
      adultOnly: true,
      load: () =>
        discoverTMDB('movie', {
          with_genres: '27',
          'vote_average.gte': '6.0',
          'vote_count.gte': '200',
          sort_by: 'popularity.desc',
        }),
    },
    {
      id: 'home-scifi',
      title: 'Sci-Fi & Dystopian Worlds',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '878',
            'vote_average.gte': '6.6',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '10765',
            'vote_average.gte': '7.0',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-real-anime',
      title: 'Real Anime Picks',
      isPoster: true,
      load: async () => {
        const [tvAnime, movieAnime] = await Promise.all([
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('movie', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([tvAnime, movieAnime], 18);
      },
    },
    {
      id: 'home-romance',
      title: 'Heart-Fluttering Romance & Date Night',
      load: async () => {
        const [m, k] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '10749',
            'vote_average.gte': '6.7',
            'vote_count.gte': '200',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_original_language: 'ko',
            with_genres: '10749|18',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, k], 18);
      },
    },
    {
      id: 'home-crime',
      title: 'Crime, Heists & Cartels',
      adultOnly: true,
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '80',
            'vote_average.gte': '7.0',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '80',
            'vote_average.gte': '7.2',
            'vote_count.gte': '180',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-asian-pinoy',
      title: 'Asian & Pinoy Spotlight',
      load: async () => {
        const [ph, ko, ja] = await Promise.all([
          discoverTMDB('movie', {
            with_original_language: 'tl',
            sort_by: 'popularity.desc',
          }),
          getKoreanMovies(),
          discoverTMDB('movie', {
            with_original_language: 'ja',
            without_genres: '16',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([ph, ko, ja], 18);
      },
    },
    {
      id: 'home-action-adventure',
      title: 'Action & Adventure',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '28|12',
            'vote_average.gte': '6.6',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '10759',
            'vote_average.gte': '7.0',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-comedies',
      title: 'Comedies',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '35',
            'vote_average.gte': '6.5',
            'vote_count.gte': '250',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '35',
            'vote_average.gte': '7.0',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-decade-classics',
      title: '90s & 2000s Nostalgia Classics',
      load: () =>
        discoverTMDB('movie', {
          'primary_release_date.gte': '1990-01-01',
          'primary_release_date.lte': '2009-12-31',
          'vote_average.gte': '7.6',
          'vote_count.gte': '1200',
          sort_by: 'popularity.desc',
        }),
    },
    {
      id: 'home-documentaries',
      title: 'Documentaries & True Stories',
      load: async () => {
        const [m, t] = await Promise.all([
          discoverTMDB('movie', {
            with_genres: '99',
            'vote_count.gte': '80',
            sort_by: 'popularity.desc',
          }),
          discoverTMDB('tv', {
            with_genres: '99',
            'vote_count.gte': '50',
            sort_by: 'popularity.desc',
          }),
        ]);
        return interleaveUniqueTitles([m, t], 18);
      },
    },
    {
      id: 'home-family',
      title: 'Family & Animated Favorites',
      load: () =>
        discoverTMDB('movie', {
          with_genres: '16|10751',
          'vote_average.gte': '6.8',
          'vote_count.gte': '250',
          sort_by: 'popularity.desc',
        }),
    },
  ];
}

export async function loadCuratedRowCached(
  row: CuratedRowDefinition,
  ctx: CuratedLoadContext,
): Promise<Title[]> {
  // Don't heavily cache live Global Chat mentions (they have their own short 2-min TTL)
  const isLiveChatRow = row.id.endsWith('-chat-mentions');
  if (!isLiveChatRow) {
    const cached = rowResultCache.get(row.id);
    if (cached && Date.now() - cached.timestamp < ROW_CACHE_TTL_MS) {
      return cached.titles;
    }
  }

  try {
    const results = await row.load(ctx);
    if (!isLiveChatRow && results.length > 0) {
      rowResultCache.set(row.id, { timestamp: Date.now(), titles: results });
    }
    return results;
  } catch {
    return [];
  }
}
