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

export function Movies() {
  const { titles, loading } = useCatalog();

  const movies = useMemo(() => titles.filter((t) => t.type === 'movie'), [titles]);
  const featuredMovies = useMemo(() => featured(movies, 'movie', 3), [movies]);
  const trendingMovies = useMemo(() => trending(movies, 'movie'), [movies]);
  const top10Movies = useMemo(() => topTen(movies, 'movie'), [movies]);

  const { popularMovies, newReleaseMovies, initialSeenIds } = useMemo(() => {
    const seen = new Set<string>();
    for (const t of [...trendingMovies, ...top10Movies]) {
      if (t?.id) seen.add(t.id);
    }

    const pop = dedupeRowAgainstSeen(popular(movies, 'movie'), seen, 6, 18);
    const fresh = dedupeRowAgainstSeen(newReleases(movies, 'movie'), seen, 6, 18);

    return {
      popularMovies: pop,
      newReleaseMovies: fresh,
      initialSeenIds: Array.from(seen),
    };
  }, [movies, trendingMovies, top10Movies]);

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
      {featuredMovies.length > 0 ? (
        <HeroBanner titles={featuredMovies} />
      ) : (
        <div style={{ height: 'var(--nav-h)' }} />
      )}

      <Banner />

      <CategoryNav />

      <div style={{ position: 'relative', zIndex: 3 }}>
        {movies.length === 0 ? (
          <div className="empty">
            <h2>No Movies found</h2>
            <p>There are no movies available right now.</p>
          </div>
        ) : (
          <>
            <MovieCarousel title="Trending Movies" titles={trendingMovies} />
            <TopTenCarousel title="Top 10 Movies Today" titles={top10Movies} />
            <MovieCarousel title="Popular Movies" titles={popularMovies} />
            <MovieCarousel title="New Releases" titles={newReleaseMovies} />

            {/* Lazy-Loaded Curated Movie Categories */}
            <CuratedRowsFeed scope="movies" initialSeenIds={initialSeenIds} />
          </>
        )}
      </div>
    </div>
  );
}
