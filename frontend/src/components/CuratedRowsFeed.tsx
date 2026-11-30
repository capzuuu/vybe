import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCatalog } from '../contexts/CatalogContext';
import { useProfiles } from '../contexts/ProfileContext';
import type { Title } from '../types';
import {
  dedupeRowAgainstSeen,
  getCuratedRowsForScope,
  loadCuratedRowCached,
  type CuratedPageScope,
  type CuratedRowDefinition,
} from '../services/curatedRowsService';
import { MovieCarousel } from './MovieCarousel';
import { LoadingSkeleton } from './ui/LoadingSkeleton';

const KIDS_RATINGS = new Set(['ALL', '7+']);
const BATCH_SIZE = 3;

interface LoadedCuratedRow {
  id: string;
  title: string;
  titles: Title[];
  isPoster?: boolean;
}

interface CuratedRowsFeedProps {
  scope: CuratedPageScope;
  /** Title IDs already shown above this feed so curated rows prioritize fresh posters. */
  initialSeenIds?: string[];
}

export function CuratedRowsFeed({ scope, initialSeenIds = [] }: CuratedRowsFeedProps) {
  const { getTitle, registerTitles } = useCatalog();
  const { activeProfile } = useProfiles();
  const isKids = Boolean(activeProfile?.kids);

  const definitions = useMemo<CuratedRowDefinition[]>(() => {
    const all = getCuratedRowsForScope(scope);
    return isKids ? all.filter((row) => !row.adultOnly) : all;
  }, [scope, isKids]);

  const [loadedRows, setLoadedRows] = useState<LoadedCuratedRow[]>([]);
  const [nextIndex, setNextIndex] = useState(0);
  const [isLoadingBatch, setIsLoadingBatch] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set(initialSeenIds));
  const loadingRef = useRef(false);
  const nextIndexRef = useRef(0);
  const generationRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const getTitleRef = useRef(getTitle);
  getTitleRef.current = getTitle;

  // Keep top-row seen IDs synced into our deduplication set without resetting loaded rows
  useEffect(() => {
    for (const id of initialSeenIds) {
      if (id) seenIdsRef.current.add(id);
    }
  }, [initialSeenIds]);

  // Reset feed cleanly when switching scope or kids profile mode
  useEffect(() => {
    generationRef.current += 1;
    loadingRef.current = false;
    nextIndexRef.current = 0;
    seenIdsRef.current = new Set(initialSeenIds);
    setLoadedRows([]);
    setNextIndex(0);
    setIsLoadingBatch(false);
    return () => {
      generationRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, isKids]);

  const loadNextBatch = useCallback(async () => {
    if (loadingRef.current) return;
    const start = nextIndexRef.current;
    if (start >= definitions.length) return;

    const batch = definitions.slice(start, start + BATCH_SIZE);
    if (batch.length === 0) return;

    loadingRef.current = true;
    setIsLoadingBatch(true);
    const currentGen = generationRef.current;

    try {
      const settled = await Promise.all(
        batch.map(async (def) => {
          const raw = await loadCuratedRowCached(def, {
            getTitle: (id) => getTitleRef.current(id),
          });
          const filtered = isKids ? raw.filter((t) => KIDS_RATINGS.has(t.maturity)) : raw;
          return { def, raw: filtered };
        }),
      );

      if (generationRef.current !== currentGen) return;

      const allToRegister: Title[] = [];
      const newRows: LoadedCuratedRow[] = [];

      for (const { def, raw } of settled) {
        if (raw.length === 0) continue;
        const picked = dedupeRowAgainstSeen(raw, seenIdsRef.current, def.minItems ?? 6, 18);
        if (picked.length === 0) continue;
        allToRegister.push(...picked);
        newRows.push({
          id: def.id,
          title: def.title,
          titles: picked,
          isPoster: def.isPoster,
        });
      }

      if (allToRegister.length > 0) {
        registerTitles(allToRegister);
      }

      const advancedTo = start + batch.length;
      nextIndexRef.current = advancedTo;
      setNextIndex(advancedTo);

      if (newRows.length > 0) {
        setLoadedRows((prev) => {
          const existingIds = new Set(prev.map((r) => r.id));
          const uniqueAdditions = newRows.filter((r) => !existingIds.has(r.id));
          return uniqueAdditions.length > 0 ? [...prev, ...uniqueAdditions] : prev;
        });
      }
    } finally {
      if (generationRef.current === currentGen) {
        loadingRef.current = false;
        setIsLoadingBatch(false);
      }
    }
  }, [definitions, isKids, registerTitles]);

  // Preload first batch right away so scrolling past the top rows is seamless
  useEffect(() => {
    if (nextIndex === 0 && definitions.length > 0) {
      loadNextBatch();
    }
  }, [nextIndex, definitions.length, loadNextBatch]);

  const hasMore = nextIndex < definitions.length;

  // Automatically load the next batch of 3 rows well before the user reaches the bottom
  useEffect(() => {
    if (!hasMore || isLoadingBatch) return;
    const node = sentinelRef.current;
    if (!node) return;

    if (typeof IntersectionObserver === 'undefined') {
      loadNextBatch();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadNextBatch();
        }
      },
      { rootMargin: '650px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, isLoadingBatch, nextIndex, loadNextBatch]);

  return (
    <>
      {loadedRows.map((row) => (
        <MovieCarousel
          key={row.id}
          title={row.title}
          titles={row.titles}
          isPoster={row.isPoster}
        />
      ))}

      {hasMore && (
        <div ref={sentinelRef} aria-hidden="true" style={{ minHeight: '2px' }}>
          {isLoadingBatch && <LoadingSkeleton type="row" count={6} />}
        </div>
      )}
    </>
  );
}
