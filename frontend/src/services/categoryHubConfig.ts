import type { Title } from '../types';
import { discoverTMDB } from './tmdbService';

export type CategoryHubKey = 'anime' | 'pinoy' | 'cdrama' | 'horror' | 'kids' | 'docs';

export interface CategoryHubRowSpec {
  id: string;
  title: string;
  isPoster?: boolean;
  adultOnly?: boolean;
  load: () => Promise<Title[]>;
}

export interface CategoryHubDefinition {
  key: CategoryHubKey;
  emptyTitle: string;
  trendingTitle: string;
  topTenTitle: string;
  chatRowTitle: string;
  /** Immediate rows fetched right away for hero + top fold (fast first paint). */
  loadHeroAndTopRows: () => Promise<{
    trending: Title[];
    topTen: Title[];
    featuredRow1: { title: string; titles: Title[]; isPoster?: boolean };
    featuredRow2: { title: string; titles: Title[]; isPoster?: boolean };
  }>;
  /** Lazy-loaded rows fetched in batches of 3 as user scrolls down. */
  curatedRows: CategoryHubRowSpec[];
}

function interleave(lists: Title[][], limit = 18): Title[] {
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

export const CATEGORY_HUBS: Record<CategoryHubKey, CategoryHubDefinition> = {
  anime: {
    key: 'anime',
    emptyTitle: 'No Anime found',
    trendingTitle: 'Trending Anime',
    topTenTitle: 'Top 10 Anime Today',
    chatRowTitle: 'Anime Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, actionRes, movieRes] = await Promise.allSettled([
        discoverTMDB('tv', {
          with_genres: '16',
          with_original_language: 'ja',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('tv', {
          with_genres: '16',
          with_original_language: 'ja',
          sort_by: 'vote_average.desc',
          'vote_count.gte': '400',
        }),
        discoverTMDB('tv', {
          with_genres: '16,10759',
          with_original_language: 'ja',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '16',
          with_original_language: 'ja',
          'vote_count.gte': '150',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Action & Shonen Anime',
          titles: actionRes.status === 'fulfilled' ? actionRes.value : [],
          isPoster: true,
        },
        featuredRow2: {
          title: 'Anime Movies & Studio Classics',
          titles: movieRes.status === 'fulfilled' ? movieRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'anime-isekai-fantasy',
        title: 'Sci-Fi, Fantasy & Isekai',
        isPoster: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16,10765',
            with_original_language: 'ja',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-critically-acclaimed',
        title: 'Critically Acclaimed Anime (8.0+ Rated)',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_average.gte': '8.2',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-new-airing',
        title: 'New & Airing Anime',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'first_air_date.gte': '2024-01-01',
            'vote_count.gte': '15',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-hidden-gems',
        title: 'Hidden Gem Anime',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_average.gte': '7.9',
            'vote_count.gte': '40',
            'vote_count.lte': '350',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'anime-comedy-slice',
        title: 'Comedy & Slice-of-Life Anime',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16,35',
            with_original_language: 'ja',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-mystery-dark',
        title: 'Mystery, Crime & Psychological Anime',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16,9648',
            with_original_language: 'ja',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-drama-emotional',
        title: 'Emotional & Drama Anime',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16,18',
            with_original_language: 'ja',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-90s-2000s',
        title: '90s & 2000s Classic Anime',
        isPoster: true,
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16',
            with_original_language: 'ja',
            'first_air_date.gte': '1990-01-01',
            'first_air_date.lte': '2009-12-31',
            'vote_average.gte': '7.6',
            'vote_count.gte': '120',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'anime-top-movies',
        title: 'Top-Rated Anime Films',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16',
            with_original_language: 'ja',
            'vote_average.gte': '7.6',
            'vote_count.gte': '200',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'anime-more-popular',
        title: 'More Fan-Favorite Anime',
        isPoster: true,
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('tv', {
              with_genres: '16',
              with_original_language: 'ja',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('tv', {
              with_genres: '16',
              with_original_language: 'ja',
              sort_by: 'popularity.desc',
              page: '3',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },

  pinoy: {
    key: 'pinoy',
    emptyTitle: 'No Pinoy titles found',
    trendingTitle: 'Trending Pinoy Movies',
    topTenTitle: 'Top 10 Pinoy Picks Today',
    chatRowTitle: 'Pinoy Picks Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, seriesRes, romanceRes] = await Promise.allSettled([
        discoverTMDB('movie', {
          with_original_language: 'tl',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_original_language: 'tl',
          sort_by: 'vote_average.desc',
          'vote_count.gte': '15',
        }),
        discoverTMDB('tv', {
          with_origin_country: 'PH',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_original_language: 'tl',
          with_genres: '10749',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Pinoy Teleseryes & Series',
          titles: seriesRes.status === 'fulfilled' ? seriesRes.value : [],
        },
        featuredRow2: {
          title: 'Kilig & Pinoy Romance',
          titles: romanceRes.status === 'fulfilled' ? romanceRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'pinoy-comedy',
        title: 'Laugh-Out-Loud Pinoy Comedies',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            with_genres: '35',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-drama',
        title: 'Heartfelt Pinoy Dramas',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            with_genres: '18',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-horror-thriller',
        title: 'Pinoy Horror & Suspense',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            with_genres: '27|53',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-action-crime',
        title: 'Pinoy Action & Crime',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            with_genres: '28|80',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-latest',
        title: 'Latest Pinoy Releases',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            'primary_release_date.gte': '2023-01-01',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-ph-originals',
        title: 'Philippine Cinema & Indie Gems',
        load: () =>
          discoverTMDB('movie', {
            with_origin_country: 'PH',
            sort_by: 'popularity.desc',
            page: '2',
          }),
      },
      {
        id: 'pinoy-classics',
        title: 'Classic Pinoy Cinema',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'tl',
            'primary_release_date.gte': '1990-01-01',
            'primary_release_date.lte': '2016-12-31',
            'vote_count.gte': '8',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'pinoy-more-series',
        title: 'More Pinoy Teleseryes',
        load: () =>
          discoverTMDB('tv', {
            with_origin_country: 'PH',
            sort_by: 'popularity.desc',
            page: '2',
          }),
      },
      {
        id: 'pinoy-more-movies',
        title: 'More Trending Pinoy Movies',
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('movie', {
              with_original_language: 'tl',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('movie', {
              with_original_language: 'tl',
              sort_by: 'popularity.desc',
              page: '3',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },

  cdrama: {
    key: 'cdrama',
    emptyTitle: 'No C-Dramas found',
    trendingTitle: 'Trending C-Dramas',
    topTenTitle: 'Top 10 C-Dramas Today',
    chatRowTitle: 'C-Dramas Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, romanceRes, wuxiaRes] = await Promise.allSettled([
        discoverTMDB('tv', {
          with_original_language: 'zh',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('tv', {
          with_original_language: 'zh',
          sort_by: 'vote_average.desc',
          'vote_count.gte': '40',
        }),
        discoverTMDB('tv', {
          with_original_language: 'zh',
          with_genres: '18',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('tv', {
          with_original_language: 'zh',
          with_genres: '10765|10759',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Heart-Fluttering C-Drama Romance',
          titles: romanceRes.status === 'fulfilled' ? romanceRes.value : [],
        },
        featuredRow2: {
          title: 'Wuxia, Historical & Fantasy C-Dramas',
          titles: wuxiaRes.status === 'fulfilled' ? wuxiaRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'cdrama-critically-acclaimed',
        title: 'Critically Acclaimed C-Dramas (8.0+ Rated)',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'zh',
            'vote_average.gte': '8.0',
            'vote_count.gte': '35',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'cdrama-new-airing',
        title: 'Just Dropped & New C-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'zh',
            'first_air_date.gte': '2024-01-01',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'cdrama-hidden-gems',
        title: 'Hidden Gem C-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'zh',
            'vote_average.gte': '7.8',
            'vote_count.gte': '15',
            'vote_count.lte': '140',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'cdrama-mystery-crime',
        title: 'Mystery, Crime & Suspense C-Dramas',
        adultOnly: true,
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'zh',
            with_genres: '9648|80',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'cdrama-comedy',
        title: 'Comedy & Lighthearted C-Dramas',
        load: () =>
          discoverTMDB('tv', {
            with_original_language: 'zh',
            with_genres: '35',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'cdrama-chinese-movies',
        title: 'Acclaimed Chinese Cinema',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'zh',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'cdrama-martial-arts',
        title: 'Martial Arts & Action Films',
        load: () =>
          discoverTMDB('movie', {
            with_original_language: 'zh',
            with_genres: '28',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'cdrama-thai-jdrama',
        title: 'Thai & J-Drama Bonus Picks',
        load: async () => {
          const [th, ja] = await Promise.all([
            discoverTMDB('tv', {
              with_original_language: 'th',
              sort_by: 'popularity.desc',
            }),
            discoverTMDB('tv', {
              with_original_language: 'ja',
              without_genres: '16',
              sort_by: 'popularity.desc',
            }),
          ]);
          return interleave([th, ja], 18);
        },
      },
      {
        id: 'cdrama-more-popular',
        title: 'More Popular C-Dramas',
        isPoster: true,
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('tv', {
              with_original_language: 'zh',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('tv', {
              with_original_language: 'zh',
              sort_by: 'popularity.desc',
              page: '3',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },

  horror: {
    key: 'horror',
    emptyTitle: 'No Horror titles found',
    trendingTitle: 'Trending Horror',
    topTenTitle: 'Top 10 Horror Today',
    chatRowTitle: 'Horror Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, thrillRes, seriesRes] = await Promise.allSettled([
        discoverTMDB('movie', {
          with_genres: '27',
          'vote_count.gte': '120',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '27',
          'vote_count.gte': '400',
          sort_by: 'vote_average.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '27,53',
          'vote_count.gte': '150',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('tv', {
          with_genres: '9648|10765',
          'vote_average.gte': '7.0',
          'vote_count.gte': '120',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Supernatural & Psychological Terror',
          titles: thrillRes.status === 'fulfilled' ? thrillRes.value : [],
        },
        featuredRow2: {
          title: 'Dark Mystery & Horror Series',
          titles: seriesRes.status === 'fulfilled' ? seriesRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'horror-asian',
        title: 'Asian Horror (Korean, Japanese & Thai)',
        adultOnly: true,
        load: async () => {
          const [ko, ja, th] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '27',
              with_original_language: 'ko',
              sort_by: 'popularity.desc',
            }),
            discoverTMDB('movie', {
              with_genres: '27',
              with_original_language: 'ja',
              sort_by: 'popularity.desc',
            }),
            discoverTMDB('movie', {
              with_genres: '27',
              with_original_language: 'th',
              sort_by: 'popularity.desc',
            }),
          ]);
          return interleave([ko, ja, th], 18);
        },
      },
      {
        id: 'horror-new-releases',
        title: 'New Horror Releases',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27',
            'primary_release_date.gte': '2024-01-01',
            'vote_count.gte': '40',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'horror-hidden-gems',
        title: 'Hidden Gem Horror',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27',
            'vote_average.gte': '6.8',
            'vote_count.gte': '80',
            'vote_count.lte': '800',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'horror-scifi-monster',
        title: 'Sci-Fi & Monster Horror',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27,878',
            'vote_count.gte': '100',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'horror-quick-scares',
        title: 'Quick Scares (Under 100 Min)',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27',
            'with_runtime.gte': '65',
            'with_runtime.lte': '100',
            'vote_average.gte': '6.2',
            'vote_count.gte': '150',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'horror-classics',
        title: '80s & 90s Horror Classics',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27',
            'primary_release_date.gte': '1980-01-01',
            'primary_release_date.lte': '1999-12-31',
            'vote_count.gte': '300',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'horror-comedy',
        title: 'Horror Comedies',
        adultOnly: true,
        load: () =>
          discoverTMDB('movie', {
            with_genres: '27,35',
            'vote_count.gte': '120',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'horror-more-popular',
        title: 'More Late-Night Scares',
        adultOnly: true,
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '27',
              'vote_count.gte': '100',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('movie', {
              with_genres: '27',
              'vote_count.gte': '100',
              sort_by: 'popularity.desc',
              page: '3',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },

  kids: {
    key: 'kids',
    emptyTitle: 'No Kids & Family titles found',
    trendingTitle: 'Popular Kids & Family Movies',
    topTenTitle: 'Top 10 Family Favorites Today',
    chatRowTitle: 'Family Picks Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, seriesRes, fantasyRes] = await Promise.allSettled([
        discoverTMDB('movie', {
          with_genres: '16|10751',
          certification_country: 'US',
          'certification.lte': 'PG',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '16|10751',
          'vote_count.gte': '600',
          sort_by: 'vote_average.desc',
        }),
        discoverTMDB('tv', {
          with_genres: '10762|10751',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '10751,14',
          'vote_count.gte': '150',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Kids & Cartoon Series',
          titles: seriesRes.status === 'fulfilled' ? seriesRes.value : [],
        },
        featuredRow2: {
          title: 'Magical Fantasy & Adventures',
          titles: fantasyRes.status === 'fulfilled' ? fantasyRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'kids-animated-blockbusters',
        title: 'Animated Blockbusters',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16',
            without_original_language: 'ja',
            'vote_count.gte': '500',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-family-comedies',
        title: 'Family Comedies Everyone Loves',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '10751,35',
            'vote_count.gte': '200',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-short-animated',
        title: 'Quick Animated Watches (Under 95 Min)',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16',
            'with_runtime.gte': '60',
            'with_runtime.lte': '95',
            'vote_average.gte': '6.5',
            'vote_count.gte': '180',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-critically-acclaimed',
        title: 'Critically Acclaimed Animated Films',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16,10751',
            'vote_average.gte': '7.5',
            'vote_count.gte': '400',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'kids-animated-tv',
        title: 'Animated TV Series for Kids',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '16,10762',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-90s-2000s',
        title: '90s & 2000s Family Classics',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16|10751',
            'primary_release_date.gte': '1990-01-01',
            'primary_release_date.lte': '2009-12-31',
            'vote_average.gte': '7.0',
            'vote_count.gte': '500',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-new-releases',
        title: 'New Family Releases',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '16|10751',
            'primary_release_date.gte': '2024-01-01',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'kids-more-family',
        title: 'More Family & Kids Hits',
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '16|10751',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('movie', {
              with_genres: '16|10751',
              sort_by: 'popularity.desc',
              page: '3',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },

  docs: {
    key: 'docs',
    emptyTitle: 'No Documentaries found',
    trendingTitle: 'Trending Documentaries',
    topTenTitle: 'Top 10 Documentaries Today',
    chatRowTitle: 'Docs Mentioned in Global Chat',
    loadHeroAndTopRows: async () => {
      const [popRes, topRes, seriesRes, crimeRes] = await Promise.allSettled([
        discoverTMDB('movie', {
          with_genres: '99',
          'vote_count.gte': '40',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '99',
          'vote_count.gte': '150',
          sort_by: 'vote_average.desc',
        }),
        discoverTMDB('tv', {
          with_genres: '99',
          'vote_count.gte': '30',
          sort_by: 'popularity.desc',
        }),
        discoverTMDB('movie', {
          with_genres: '99,80',
          sort_by: 'popularity.desc',
        }),
      ]);
      return {
        trending: popRes.status === 'fulfilled' ? popRes.value : [],
        topTen: topRes.status === 'fulfilled' ? topRes.value : [],
        featuredRow1: {
          title: 'Gripping Docuseries',
          titles: seriesRes.status === 'fulfilled' ? seriesRes.value : [],
        },
        featuredRow2: {
          title: 'True Crime & Investigations',
          titles: crimeRes.status === 'fulfilled' ? crimeRes.value : [],
        },
      };
    },
    curatedRows: [
      {
        id: 'docs-critically-acclaimed',
        title: 'Critically Acclaimed Docs (7.8+ Rated)',
        load: async () => {
          const [m, t] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '99',
              'vote_average.gte': '7.8',
              'vote_count.gte': '120',
              sort_by: 'vote_average.desc',
            }),
            discoverTMDB('tv', {
              with_genres: '99',
              'vote_average.gte': '8.0',
              'vote_count.gte': '60',
              sort_by: 'vote_average.desc',
            }),
          ]);
          return interleave([m, t], 18);
        },
      },
      {
        id: 'docs-history',
        title: 'History & Biographies',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '99,36',
            'vote_count.gte': '30',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'docs-music',
        title: 'Music & Concert Films',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '99,10402',
            'vote_count.gte': '30',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'docs-nature-science',
        title: 'Nature, Science & Space Series',
        load: () =>
          discoverTMDB('tv', {
            with_genres: '99',
            'vote_count.gte': '50',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'docs-quick',
        title: 'Quick Documentaries (Under 95 Min)',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '99',
            'with_runtime.gte': '45',
            'with_runtime.lte': '95',
            'vote_average.gte': '7.0',
            'vote_count.gte': '50',
            sort_by: 'popularity.desc',
          }),
      },
      {
        id: 'docs-recent',
        title: 'New & Recent Documentaries',
        load: async () => {
          const [m, t] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '99',
              'primary_release_date.gte': '2024-01-01',
              sort_by: 'popularity.desc',
            }),
            discoverTMDB('tv', {
              with_genres: '99',
              'first_air_date.gte': '2024-01-01',
              sort_by: 'popularity.desc',
            }),
          ]);
          return interleave([m, t], 18);
        },
      },
      {
        id: 'docs-hidden-gems',
        title: 'Hidden Gem Documentaries',
        load: () =>
          discoverTMDB('movie', {
            with_genres: '99',
            'vote_average.gte': '7.5',
            'vote_count.gte': '25',
            'vote_count.lte': '250',
            sort_by: 'vote_average.desc',
          }),
      },
      {
        id: 'docs-more',
        title: 'More Must-Watch Documentaries',
        load: async () => {
          const [p2, p3] = await Promise.all([
            discoverTMDB('movie', {
              with_genres: '99',
              sort_by: 'popularity.desc',
              page: '2',
            }),
            discoverTMDB('tv', {
              with_genres: '99',
              sort_by: 'popularity.desc',
              page: '2',
            }),
          ]);
          return interleave([p2, p3], 18);
        },
      },
    ],
  },
};
