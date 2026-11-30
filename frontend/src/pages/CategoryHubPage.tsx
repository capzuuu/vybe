import { useEffect, useMemo, useState } from 'react';
import { useCatalog } from '../contexts/CatalogContext';
import { useProfiles } from '../contexts/ProfileContext';
import { HeroBanner } from '../components/HeroBanner';
import { Banner } from '../components/Banner';
import { CategoryNav } from '../components/CategoryNav';
import { MovieCarousel } from '../components/MovieCarousel';
import { TopTenCarousel } from '../components/TopTenCarousel';
import { CuratedRowsFeed } from '../components/CuratedRowsFeed';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { CATEGORY_HUBS, type CategoryHubKey } from '../services/categoryHubConfig';
import { dedupeRowAgainstSeen } from '../services/curatedRowsService';
import { featured, sortBy } from '../services/catalogService';
import type { Title } from '../types';

const KIDS_RATINGS = new Set(['ALL', '7+']);
const TOP_CACHE_TTL_MS = 10 * 60 * 1000;

interface HubTopData {
  trending: Title[];
  topTen: Title[];
  featuredRow1: { title: string; titles: Title[]; isPoster?: boolean };
  featuredRow2: { title: string; titles: Title[]; isPoster?: boolean };
}

const topRowCache = new Map<CategoryHubKey, { timestamp: number; data: HubTopData }>();

interface CategoryHubPageProps {
  hubKey: CategoryHubKey;
}

export function CategoryHubPage({ hubKey }: CategoryHubPageProps) {
  const hub = CATEGORY_HUBS[hubKey];
  const { registerTitles } = useCatalog();
  const { activeProfile } = useProfiles();
  const isKids = Boolean(activeProfile?.kids);

  const cachedEntry = topRowCache.get(hubKey);
  const initialData =
    cachedEntry && Date.now() - cachedEntry.timestamp < TOP_CACHE_TTL_MS
      ? cachedEntry.data
      : null;

  const [data, setData] = useState<HubTopData | null>(initialData);
  const [loading, setLoading] = useState(!initialData);

  useEffect(() => {
    const cached = topRowCache.get(hubKey);
    if (cached && Date.now() - cached.timestamp < TOP_CACHE_TTL_MS) {
      setData(cached.data);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setData(null);

    hub
      .loadHeroAndTopRows()
      .then((res) => {
        if (!active) return;
        topRowCache.set(hubKey, { timestamp: Date.now(), data: res });
        setData(res);

        const allFetched = [
          ...res.trending,
          ...res.topTen,
          ...res.featuredRow1.titles,
          ...res.featuredRow2.titles,
        ];
        if (allFetched.length > 0) {
          registerTitles(allFetched);
        }
      })
      .catch(() => {
        if (active) {
          setData({
            trending: [],
            topTen: [],
            featuredRow1: { title: '', titles: [] },
            featuredRow2: { title: '', titles: [] },
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [hubKey, hub, registerTitles]);

  const filterForProfile = (list: Title[]): Title[] =>
    isKids ? list.filter((t) => KIDS_RATINGS.has(t.maturity)) : list;

  const {
    heroTitles,
    trendingTitles,
    top10Titles,
    row1Titles,
    row2Titles,
    initialSeenIds,
  } = useMemo(() => {
    if (!data) {
      return {
        heroTitles: [] as Title[],
        trendingTitles: [] as Title[],
        top10Titles: [] as Title[],
        row1Titles: [] as Title[],
        row2Titles: [] as Title[],
        initialSeenIds: [] as string[],
      };
    }

    const rawTrending = filterForProfile(data.trending);
    const rawTopTen = filterForProfile(data.topTen);
    const rawRow1 = filterForProfile(data.featuredRow1.titles);
    const rawRow2 = filterForProfile(data.featuredRow2.titles);

    const heroPool = rawTrending.length > 0 ? rawTrending : rawTopTen;
    const hero = featured(heroPool, undefined, 4);
    const trendingSorted = [...rawTrending].sort(sortBy.trend).slice(0, 18);
    const top10 = rawTopTen.slice(0, 10);

    const seen = new Set<string>();
    for (const t of [...trendingSorted, ...top10]) {
      if (t?.id) seen.add(t.id);
    }

    const r1 = dedupeRowAgainstSeen(rawRow1, seen, 6, 18);
    const r2 = dedupeRowAgainstSeen(rawRow2, seen, 6, 18);

    return {
      heroTitles: hero,
      trendingTitles: trendingSorted,
      top10Titles: top10,
      row1Titles: r1,
      row2Titles: r2,
      initialSeenIds: Array.from(seen),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isKids]);

  if (loading) {
    return (
      <div className="page">
        <LoadingSkeleton type="hero" />
        <LoadingSkeleton type="row" />
        <LoadingSkeleton type="row" />
      </div>
    );
  }

  const hasContent =
    trendingTitles.length > 0 ||
    top10Titles.length > 0 ||
    row1Titles.length > 0 ||
    row2Titles.length > 0;

  return (
    <div className="page">
      {heroTitles.length > 0 ? (
        <HeroBanner titles={heroTitles} />
      ) : (
        <div style={{ height: 'var(--nav-h)' }} />
      )}

      <Banner />

      <CategoryNav />

      <div style={{ position: 'relative', zIndex: 3 }}>
        {!hasContent ? (
          <div className="empty">
            <h2>{hub.emptyTitle}</h2>
            <p>There are no titles available in this category right now.</p>
          </div>
        ) : (
          <>
            <MovieCarousel title={hub.trendingTitle} titles={trendingTitles} />
            <TopTenCarousel title={hub.topTenTitle} titles={top10Titles} />
            {data?.featuredRow1.title && row1Titles.length > 0 && (
              <MovieCarousel
                title={data.featuredRow1.title}
                titles={row1Titles}
                isPoster={data.featuredRow1.isPoster}
              />
            )}
            {data?.featuredRow2.title && row2Titles.length > 0 && (
              <MovieCarousel
                title={data.featuredRow2.title}
                titles={row2Titles}
                isPoster={data.featuredRow2.isPoster}
              />
            )}

            {/* Lazy-Loaded Curated Category Rows */}
            <CuratedRowsFeed scope={hubKey} initialSeenIds={initialSeenIds} />
          </>
        )}
      </div>
    </div>
  );
}
