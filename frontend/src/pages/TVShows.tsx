import { useMemo } from 'react';
import { useCatalog } from '../contexts/CatalogContext';
import { HeroBanner } from '../components/HeroBanner';
import { Banner } from '../components/Banner';
import { CategoryNav } from '../components/CategoryNav';
import { MovieCarousel } from '../components/MovieCarousel';
import { TopTenCarousel } from '../components/TopTenCarousel';
import { CuratedRowsFeed } from '../components/CuratedRowsFeed';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { dedupeRowAgainstSeen } from '../services/curatedRowsService';
import {
  featured,
  trending,
  popular,
  topTen,
  newReleases,
} from '../services/catalogService';

export function TVShows() {
  const { titles, loading } = useCatalog();

  const series = useMemo(() => titles.filter((t) => t.type === 'series'), [titles]);
  const featuredSeries = useMemo(() => featured(series, 'series', 3), [series]);
  const trendingSeries = useMemo(() => trending(series, 'series'), [series]);
  const top10Series = useMemo(() => topTen(series, 'series'), [series]);

  const { popularSeries, newReleaseSeries, initialSeenIds } = useMemo(() => {
    const seen = new Set<string>();
    for (const t of [...trendingSeries, ...top10Series]) {
      if (t?.id) seen.add(t.id);
    }

    const pop = dedupeRowAgainstSeen(popular(series, 'series'), seen, 6, 18);
    const fresh = dedupeRowAgainstSeen(newReleases(series, 'series'), seen, 6, 18);

    return {
      popularSeries: pop,
      newReleaseSeries: fresh,
      initialSeenIds: Array.from(seen),
    };
  }, [series, trendingSeries, top10Series]);

  if (loading) {
    return (
      <div className="page">
        <LoadingSkeleton type="hero" />
        <LoadingSkeleton type="row" />
      </div>
    );
  }

  return (
    <div className="page">
      {featuredSeries.length > 0 ? (
        <HeroBanner titles={featuredSeries} />
      ) : (
        <div style={{ height: 'var(--nav-h)' }} />
      )}

      <Banner />

      <CategoryNav />

      <div style={{ position: 'relative', zIndex: 3 }}>
        {series.length === 0 ? (
          <div className="empty">
            <h2>No Series found</h2>
            <p>There are no series available right now.</p>
          </div>
        ) : (
          <>
            <MovieCarousel title="Trending Series" titles={trendingSeries} />
            <TopTenCarousel title="Top 10 Series Today" titles={top10Series} />
            <MovieCarousel title="Popular Series" titles={popularSeries} />
            <MovieCarousel title="New Episodes" titles={newReleaseSeries} />

            {/* Lazy-Loaded Curated TV Show Categories */}
            <CuratedRowsFeed scope="tv" initialSeenIds={initialSeenIds} />
          </>
        )}
      </div>
    </div>
  );
}
