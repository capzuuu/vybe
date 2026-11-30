import { useState, useEffect, useMemo } from 'react';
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
  getPopularKDramas,
  getTopRatedKDramas,
  getRomanceKDramas,
  getThrillerKDramas,
  getKoreanMovies,
  featured,
  sortBy,
} from '../services/catalogService';
import type { Title } from '../types';

export function KDrama() {
  const { registerTitles } = useCatalog();
  const [loading, setLoading] = useState(true);

  // Category streams
  const [popularDramas, setPopularDramas] = useState<Title[]>([]);
  const [topRatedDramas, setTopRatedDramas] = useState<Title[]>([]);
  const [romanceDramas, setRomanceDramas] = useState<Title[]>([]);
  const [thrillerDramas, setThrillerDramas] = useState<Title[]>([]);
  const [koreanMovies, setKoreanMovies] = useState<Title[]>([]);

  useEffect(() => {
    let active = true;

    Promise.allSettled([
      getPopularKDramas(),
      getTopRatedKDramas(),
      getRomanceKDramas(),
      getThrillerKDramas(),
      getKoreanMovies(),
    ])
      .then(([popRes, topRes, romRes, thrRes, movRes]) => {
        if (!active) return;
        const pop = popRes.status === 'fulfilled' ? popRes.value : [];
        const top = topRes.status === 'fulfilled' ? topRes.value : [];
        const rom = romRes.status === 'fulfilled' ? romRes.value : [];
        const thr = thrRes.status === 'fulfilled' ? thrRes.value : [];
        const mov = movRes.status === 'fulfilled' ? movRes.value : [];

        setPopularDramas(pop);
        setTopRatedDramas(top);
        setRomanceDramas(rom);
        setThrillerDramas(thr);
        setKoreanMovies(mov);

        // Register all in global catalog context so player & modals can immediately load them
        const allFetched = [...pop, ...top, ...rom, ...thr, ...mov];
        if (allFetched.length > 0) {
          registerTitles(allFetched);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [registerTitles]);

  // Memoized lists with cross-row deduplication (Hooks must be called unconditionally on EVERY render)
  const featuredDramas = useMemo(() => featured(popularDramas, 'series', 3), [popularDramas]);
  const trendingDramas = useMemo(() => [...popularDramas].sort(sortBy.trend).slice(0, 18), [popularDramas]);
  const top10Dramas = useMemo(() => topRatedDramas.slice(0, 10), [topRatedDramas]);

  const { romanticRows, thrillerRows, movieRows, initialSeenIds } = useMemo(() => {
    const seen = new Set<string>();
    for (const t of [...trendingDramas, ...top10Dramas]) {
      if (t?.id) seen.add(t.id);
    }

    const rom = dedupeRowAgainstSeen(romanceDramas, seen, 6, 18);
    const thr = dedupeRowAgainstSeen(thrillerDramas, seen, 6, 18);
    const mov = dedupeRowAgainstSeen(koreanMovies, seen, 6, 18);

    return {
      romanticRows: rom,
      thrillerRows: thr,
      movieRows: mov,
      initialSeenIds: Array.from(seen),
    };
  }, [trendingDramas, top10Dramas, romanceDramas, thrillerDramas, koreanMovies]);

  const hasContent =
    popularDramas.length > 0 ||
    topRatedDramas.length > 0 ||
    romanceDramas.length > 0 ||
    thrillerDramas.length > 0 ||
    koreanMovies.length > 0;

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
      {featuredDramas.length > 0 ? (
        <HeroBanner titles={featuredDramas} />
      ) : (
        <div style={{ height: 'var(--nav-h)' }} />
      )}

      <Banner />

      <CategoryNav />

      <div style={{ position: 'relative', zIndex: 3 }}>
        {!hasContent ? (
          <div className="empty">
            <h2>No Korean Titles found</h2>
            <p>There are no titles available right now.</p>
          </div>
        ) : (
          <>
            <MovieCarousel title="Trending K-Dramas" titles={trendingDramas} />
            <TopTenCarousel title="Top 10 K-Dramas Today" titles={top10Dramas} />
            <MovieCarousel title="Heart-Fluttering Romance" titles={romanticRows} />
            <MovieCarousel title="Thrilling & Suspenseful Dramas" titles={thrillerRows} />
            <MovieCarousel title="Acclaimed Korean Cinema" titles={movieRows} />

            {/* Lazy-Loaded Curated K-Drama & Korean Cinema Categories */}
            <CuratedRowsFeed scope="kdrama" initialSeenIds={initialSeenIds} />
          </>
        )}
      </div>
    </div>
  );
}

