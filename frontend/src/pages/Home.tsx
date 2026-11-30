import { useState, useEffect, useMemo } from 'react';
import { useCatalog } from '../contexts/CatalogContext';
import { useLibrary } from '../contexts/ProfileContext';
import { HeroBanner } from '../components/HeroBanner';
import { Banner } from '../components/Banner';
import { CategoryNav } from '../components/CategoryNav';
import { MovieCarousel } from '../components/MovieCarousel';
import { TopTenCarousel } from '../components/TopTenCarousel';
import { CuratedRowsFeed } from '../components/CuratedRowsFeed';
import { getTodayHoliday, byHoliday, fetchLiveHolidayTitles } from '../services/holidayService';
import { dedupeRowAgainstSeen } from '../services/curatedRowsService';
import type { Title } from '../types';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import {
  featured,
  trending,
  popular,
  topTen,
  newReleases,
  recommended,
} from '../services/catalogService';

export function Home() {
  const { titles, loading, registerTitles, getTitle } = useCatalog();
  const { progress, myList, likes } = useLibrary();
  const [liveHolidayTitles, setLiveHolidayTitles] = useState<Title[]>([]);

  // Dynamic holiday detection and matching (e.g. Halloween, Christmas, etc.)
  const currentHoliday = useMemo(() => getTodayHoliday(), []);

  useEffect(() => {
    if (!currentHoliday) return;
    let active = true;
    fetchLiveHolidayTitles(currentHoliday).then((fetched) => {
      if (!active || !fetched.length) return;
      registerTitles(fetched);
      setLiveHolidayTitles(fetched);
    });
    return () => {
      active = false;
    };
  }, [currentHoliday, registerTitles]);

  // Standard Default Catalog (memoized)
  const featuredTitles = useMemo(() => featured(titles, undefined, 5), [titles]);
  const trendingTitles = useMemo(() => trending(titles), [titles]);
  const top10Titles = useMemo(() => topTen(titles), [titles]);

  // Holiday titles: merge live fetched holiday titles with local catalog matches (memoized)
  const holidayTitles = useMemo(() => {
    if (!currentHoliday) return [];
    const catalogHolidayTitles = byHoliday(titles, currentHoliday);
    if (liveHolidayTitles.length > 0) {
      const seen = new Set<string>();
      const combined: Title[] = [];
      for (const t of [...liveHolidayTitles, ...catalogHolidayTitles]) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          combined.push(t);
        }
      }
      return combined.slice(0, 18);
    }
    return catalogHolidayTitles;
  }, [currentHoliday, titles, liveHolidayTitles]);

  // Continue watching titles (memoized with strict id de-duplication)
  const continueWatchingTitles = useMemo(() => {
    const seen = new Set<string>();
    const list: typeof titles = [];
    for (const p of progress) {
      if (p?.titleId && !seen.has(p.titleId)) {
        seen.add(p.titleId);
        const item = getTitle(p.titleId) || titles.find((t) => t.id === p.titleId);
        if (item) list.push(item);
      }
    }
    return list;
  }, [progress, titles, getTitle]);

  // Personalization (memoized)
  const preferred = useMemo(() => {
    const listSet = new Set(myList);
    const likeSet = new Set(likes);
    return titles.filter((t) => listSet.has(t.id) || likeSet.has(t.id));
  }, [titles, myList, likes]);

  // Cross-row deduplicated top rows so users see fresh posters as they scroll
  const { recommendedTitles, popularTitles, newReleaseTitles, initialSeenIds } = useMemo(() => {
    const seen = new Set<string>();
    for (const t of [...trendingTitles, ...top10Titles, ...holidayTitles]) {
      if (t?.id) seen.add(t.id);
    }

    const rec = dedupeRowAgainstSeen(recommended(titles, preferred), seen, 6, 18);
    const pop = dedupeRowAgainstSeen(popular(titles), seen, 6, 18);
    const fresh = dedupeRowAgainstSeen(newReleases(titles), seen, 6, 18);

    return {
      recommendedTitles: rec,
      popularTitles: pop,
      newReleaseTitles: fresh,
      initialSeenIds: Array.from(seen),
    };
  }, [titles, preferred, trendingTitles, top10Titles, holidayTitles]);

  // My List (memoized with strict id de-duplication)
  const myListTitles = useMemo(() => {
    const seen = new Set<string>();
    const list: typeof titles = [];
    for (const id of myList) {
      if (id && !seen.has(id)) {
        seen.add(id);
        const item = getTitle(id) || titles.find((t) => t.id === id);
        if (item) list.push(item);
      }
    }
    return list;
  }, [myList, titles, getTitle]);

  // "Because You Liked" recommendation
  const seedTitle = preferred[0];

  if (loading) {
    return (
      <div className="page">
        <LoadingSkeleton type="hero" />
        <LoadingSkeleton type="row" />
        <LoadingSkeleton type="row" />
      </div>
    );
  }

  return (
    <div className="page">
      <HeroBanner titles={featuredTitles} />

      <Banner />

      <CategoryNav />

      <div style={{ position: 'relative', zIndex: 3 }}>
        {/* Continue Watching */}
        {continueWatchingTitles.length > 0 && (
          <MovieCarousel
            title="Continue Watching"
            titles={continueWatchingTitles}
            isContinueWatching
          />
        )}

        {/* Trending Now */}
        <MovieCarousel title="Trending Now" titles={trendingTitles} />

        {/* Top 10 Today */}
        <TopTenCarousel title="Top 10 Today" titles={top10Titles} />

        {/* Dynamic Holiday Row - e.g. "Because it's Halloween" - hidden if no holiday today */}
        {currentHoliday && holidayTitles.length > 0 && (
          <MovieCarousel
            title={`Because it's ${currentHoliday.name}`}
            titles={holidayTitles}
          />
        )}

        {/* Recommended For You */}
        {recommendedTitles.length > 0 && (
          <MovieCarousel title="Recommended for You" titles={recommendedTitles} />
        )}

        {/* Popular on Vybe */}
        <MovieCarousel title="Popular on Vybe" titles={popularTitles} />

        {/* Because You Watched */}
        {seedTitle && (
          <MovieCarousel
            title={`Because you watched ${seedTitle.name}`}
            titles={titles.filter(
              (t) =>
                t.id !== seedTitle.id &&
                t.genres.some((g: string) => seedTitle.genres.includes(g))
            )}
          />
        )}

        {/* My List */}
        {myListTitles.length > 0 && (
          <MovieCarousel title="My List" titles={myListTitles} />
        )}

        {/* New Releases */}
        <MovieCarousel title="New Releases" titles={newReleaseTitles} />

        {/* Lazy-Loaded Curated Categories (Global Chat, Time-of-Day, K-Drama, Hidden Gems, Genres & More) */}
        <CuratedRowsFeed scope="home" initialSeenIds={initialSeenIds} />
      </div>
    </div>
  );
}
