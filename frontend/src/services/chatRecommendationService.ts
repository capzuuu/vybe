import type { Title } from '../types';

export interface ChatSharedRecommendation {
  id: string;
  name: string;
  type: 'movie' | 'series';
  year: number;
  rating: number;
  poster?: string | null;
  reason?: string | null;
}

export interface ChatReplyReference {
  id: string;
  sender: string;
  text: string;
  user_id?: string | null;
  session_id?: string | null;
}

export interface GlobalChatMessage {
  id: string;
  session_id: string;
  user_id?: string | null;
  sender: string;
  avatar: number;
  is_authenticated: boolean;
  text: string;
  recommendation?: ChatSharedRecommendation | null;
  reply_to?: ChatReplyReference | null;
  created_at: string;
}

export interface ChatRecommendationItem {
  title: Title;
  score: number;
  reason: string;
  matchedTopic?: string;
}

interface UserLibrarySignals {
  myList: string[];
  likes: string[];
  watchedIds: string[];
}

const GENRE_KEYWORD_MAP: Record<string, string[]> = {
  Action: ['action', 'fight', 'fighting', 'superhero', 'marvel', 'dc', 'explosive', 'combat', 'martial'],
  Adventure: ['adventure', 'quest', 'journey', 'explore', 'expedition'],
  Animation: ['animation', 'animated', 'pixar', 'cartoon', 'disney'],
  Anime: ['anime', 'manga', 'shonen', 'isekai', 'ghibli', 'naruto', 'one piece', 'attack on titan'],
  Comedy: ['comedy', 'funny', 'laugh', 'hilarious', 'sitcom', 'romcom', 'humor'],
  Crime: ['crime', 'heist', 'mafia', 'gangster', 'cartel', 'detective', 'murder', 'noir'],
  Documentary: ['documentary', 'docu', 'true story', 'real life', 'nature', 'history'],
  Drama: ['drama', 'emotional', 'cry', 'sad', 'tearjerker', 'oscar', 'deep'],
  Family: ['family', 'kids', 'wholesome', 'feel good', 'feel-good'],
  Fantasy: ['fantasy', 'magic', 'dragon', 'wizard', 'medieval', 'myth'],
  Horror: ['horror', 'scary', 'ghost', 'creepy', 'zombie', 'slasher', 'haunted', 'spooky', 'terrifying'],
  Mystery: ['mystery', 'whodunit', 'puzzle', 'clue', 'secret'],
  Romance: ['romance', 'romantic', 'love', 'heartbreak', 'couple', 'date night', 'crush'],
  'Sci-Fi': ['sci-fi', 'scifi', 'space', 'alien', 'cyberpunk', 'future', 'time travel', 'dystopia', 'robot'],
  Thriller: ['thriller', 'suspense', 'plot twist', 'twist', 'mind-bending', 'psychological', 'intense'],
};

const KDRAMA_KEYWORDS = ['kdrama', 'k-drama', 'korean', 'korea', 'seoul', 'hangul'];
const MOVIE_KEYWORDS = ['movie', 'movies', 'film', 'films', 'cinema'];
const SERIES_KEYWORDS = ['series', 'show', 'shows', 'tv show', 'episode', 'episodes', 'binge', 'season', 'kdrama', 'k-drama'];
const NEW_KEYWORDS = ['new', 'latest', 'recent', '2025', '2026', 'fresh', 'just dropped'];
const TOP_KEYWORDS = ['best', 'top', 'highest rated', 'masterpiece', 'must watch', 'must-watch'];

interface ExtractedSignals {
  genreWeights: Map<string, number>;
  wantsKDrama: number;
  wantsMovie: number;
  wantsSeries: number;
  wantsNew: number;
  wantsTop: number;
  mentionedTitleIds: Set<string>;
  mentionedGenresFromTitles: Map<string, { weight: number; sourceName: string }>;
}

function accumulateTextSignals(
  text: string,
  weight: number,
  catalog: Title[],
  signals: ExtractedSignals,
): void {
  const lower = text.toLowerCase().trim();
  if (!lower) return;

  for (const [genre, keywords] of Object.entries(GENRE_KEYWORD_MAP)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      signals.genreWeights.set(genre, (signals.genreWeights.get(genre) || 0) + weight);
    }
  }

  if (KDRAMA_KEYWORDS.some((kw) => lower.includes(kw))) {
    signals.wantsKDrama += weight;
  }
  if (MOVIE_KEYWORDS.some((kw) => lower.includes(kw))) {
    signals.wantsMovie += weight;
  }
  if (SERIES_KEYWORDS.some((kw) => lower.includes(kw))) {
    signals.wantsSeries += weight;
  }
  if (NEW_KEYWORDS.some((kw) => lower.includes(kw))) {
    signals.wantsNew += weight;
  }
  if (TOP_KEYWORDS.some((kw) => lower.includes(kw))) {
    signals.wantsTop += weight;
  }

  // Detect explicit mentions of catalog titles (at least 4 chars to avoid false positives)
  if (lower.length >= 4) {
    for (const title of catalog) {
      const nameLower = title.name.toLowerCase();
      if (nameLower.length >= 4 && lower.includes(nameLower)) {
        signals.mentionedTitleIds.add(title.id);
        for (const g of title.genres) {
          const prev = signals.mentionedGenresFromTitles.get(g);
          if (!prev || prev.weight < weight) {
            signals.mentionedGenresFromTitles.set(g, { weight, sourceName: title.name });
          }
        }
      }
    }
  }
}

export function isRecommendationAsk(text: string): boolean {
  const lower = text.toLowerCase().trim();
  if (!lower) return false;
  return (
    lower.startsWith('/rec') ||
    lower.startsWith('/recommend') ||
    lower.includes('recommend') ||
    lower.includes('suggest') ||
    lower.includes('what should i watch') ||
    lower.includes('what to watch') ||
    lower.includes('any good')
  );
}

/**
 * Multi-signal recommendation engine powering Global Chat:
 * 1. Live typing intent (draftText)
 * 2. Live global chat conversation context with recency decay
 * 3. Server-reported trending chat topics
 * 4. Personal user library affinity (likes, myList, watched novelty)
 * 5. Catalog quality, trend momentum, and genre diversity re-ranking
 */
export function computeChatRecommendations(
  catalog: Title[],
  messages: GlobalChatMessage[],
  draftText: string,
  trendingTopics: string[],
  userLibrary: UserLibrarySignals,
  limit = 6,
): ChatRecommendationItem[] {
  if (!catalog.length) return [];

  const titleById = new Map<string, Title>();
  for (const t of catalog) {
    titleById.set(t.id, t);
  }

  const draftSignals: ExtractedSignals = {
    genreWeights: new Map(),
    wantsKDrama: 0,
    wantsMovie: 0,
    wantsSeries: 0,
    wantsNew: 0,
    wantsTop: 0,
    mentionedTitleIds: new Set(),
    mentionedGenresFromTitles: new Map(),
  };

  const chatSignals: ExtractedSignals = {
    genreWeights: new Map(),
    wantsKDrama: 0,
    wantsMovie: 0,
    wantsSeries: 0,
    wantsNew: 0,
    wantsTop: 0,
    mentionedTitleIds: new Set(),
    mentionedGenresFromTitles: new Map(),
  };

  // 1. Live draft intent (highest immediate weight)
  if (draftText.trim().length >= 2) {
    accumulateTextSignals(draftText, 3.0, catalog, draftSignals);
  }

  // 2. Recent global chat stream with exponential recency decay
  const sharedBuzzIds = new Map<string, number>();
  const recentMessages = messages.slice(-18);
  for (let i = 0; i < recentMessages.length; i++) {
    const msg = recentMessages[i];
    const age = recentMessages.length - 1 - i;
    const decay = Math.pow(0.86, age);
    accumulateTextSignals(msg.text, 1.4 * decay, catalog, chatSignals);

    if (msg.recommendation?.id) {
      sharedBuzzIds.set(
        msg.recommendation.id,
        (sharedBuzzIds.get(msg.recommendation.id) || 0) + 1.5 * decay,
      );
      const recTitle = titleById.get(msg.recommendation.id);
      if (recTitle) {
        for (const g of recTitle.genres) {
          chatSignals.genreWeights.set(g, (chatSignals.genreWeights.get(g) || 0) + 0.8 * decay);
        }
      }
    }
  }

  // 3. Server-detected trending topics
  for (const topic of trendingTopics) {
    if (topic === 'K-Drama') {
      chatSignals.wantsKDrama += 1.2;
    } else {
      chatSignals.genreWeights.set(topic, (chatSignals.genreWeights.get(topic) || 0) + 1.1);
    }
  }

  // 4. User taste profile from likes + My List
  const userGenreAffinity = new Map<string, number>();
  const likeSet = new Set(userLibrary.likes);
  const listSet = new Set(userLibrary.myList);
  const watchedSet = new Set(userLibrary.watchedIds);

  let moviePref = 0;
  let seriesPref = 0;
  for (const id of [...userLibrary.likes, ...userLibrary.myList]) {
    const t = titleById.get(id);
    if (!t) continue;
    const weight = likeSet.has(id) ? 1.5 : 1.0;
    if (t.type === 'movie') moviePref += weight;
    else seriesPref += weight;
    for (const g of t.genres) {
      userGenreAffinity.set(g, (userGenreAffinity.get(g) || 0) + weight);
    }
  }

  const currentYear = new Date().getFullYear();
  const cleanDraft = draftText.toLowerCase().trim();
  const hasExplicitDraftQuery =
    draftSignals.genreWeights.size > 0 ||
    draftSignals.wantsKDrama > 0 ||
    draftSignals.mentionedTitleIds.size > 0;

  // Score every title in catalog
  const scored: ChatRecommendationItem[] = [];

  for (const title of catalog) {
    let score = 0;
    let reason = 'Trending on Vybe';
    let bestReasonStrength = 0;
    let matchedTopic: string | undefined;

    const setReason = (strength: number, label: string, topic?: string) => {
      if (strength > bestReasonStrength) {
        bestReasonStrength = strength;
        reason = label;
        matchedTopic = topic;
      }
    };

    const isKorean =
      title.language?.toLowerCase() === 'korean' ||
      title.genres.some((g) => g.toLowerCase().includes('k-drama'));

    // Base quality + momentum score
    const ratingScore = (title.rating || 6.5) * 2.4;
    const trendScore = Math.min(20, (title.trend || 0) * 0.16);
    const recencyScore = title.year >= currentYear - 1 ? 6 : title.year >= currentYear - 3 ? 3 : 0;
    score += ratingScore + trendScore + recencyScore;

    if (title.rating >= 8.2) {
      setReason(12, `Top Rated • ${title.rating.toFixed(1)}★`);
    } else if (title.trend >= 80) {
      setReason(10, 'Trending Now');
    }

    // Direct draft title name prefix/substring match
    if (cleanDraft.length >= 3 && title.name.toLowerCase().includes(cleanDraft)) {
      score += 65;
      setReason(70, 'Exact Match');
    }

    // Draft genre/topic signals
    for (const g of title.genres) {
      const dw = draftSignals.genreWeights.get(g) || 0;
      if (dw > 0) {
        score += dw * 16;
        setReason(dw * 18, `Matches "${g}"`, g);
      }
    }

    if (draftSignals.wantsKDrama > 0 && isKorean) {
      score += draftSignals.wantsKDrama * 20;
      setReason(draftSignals.wantsKDrama * 22, 'K-Drama Pick', 'K-Drama');
    }

    // Similar to title mentioned in draft
    if (draftSignals.mentionedTitleIds.has(title.id)) {
      score += 55;
      setReason(65, 'Mentioned in your message');
    } else {
      for (const g of title.genres) {
        const sim = draftSignals.mentionedGenresFromTitles.get(g);
        if (sim) {
          score += sim.weight * 12;
          setReason(sim.weight * 14, `Similar to ${sim.sourceName}`, g);
        }
      }
    }

    // Chat room live conversation signals
    for (const g of title.genres) {
      const cw = chatSignals.genreWeights.get(g) || 0;
      if (cw > 0) {
        score += Math.min(34, cw * 11);
        setReason(Math.min(38, cw * 13), `Chat Buzz • ${g}`, g);
      }
    }

    if (chatSignals.wantsKDrama > 0 && isKorean) {
      score += Math.min(36, chatSignals.wantsKDrama * 14);
      setReason(36, 'Chat Buzz • K-Drama', 'K-Drama');
    }

    const buzz = sharedBuzzIds.get(title.id) || 0;
    if (buzz > 0) {
      score += Math.min(26, buzz * 12);
      setReason(32, 'Shared in Global Chat');
    }

    if (chatSignals.mentionedTitleIds.has(title.id)) {
      score += 24;
      setReason(34, 'Discussed in Chat');
    } else {
      for (const g of title.genres) {
        const sim = chatSignals.mentionedGenresFromTitles.get(g);
        if (sim) {
          score += Math.min(22, sim.weight * 9);
          setReason(26, `Because chat likes ${sim.sourceName}`, g);
        }
      }
    }

    // Media type & freshness intent
    const totalMovieIntent = draftSignals.wantsMovie + chatSignals.wantsMovie * 0.5;
    const totalSeriesIntent = draftSignals.wantsSeries + chatSignals.wantsSeries * 0.5;
    if (totalMovieIntent > totalSeriesIntent && title.type === 'movie') {
      score += 10;
    } else if (totalSeriesIntent > totalMovieIntent && title.type === 'series') {
      score += 10;
    }

    if (draftSignals.wantsNew + chatSignals.wantsNew > 0 && title.year >= currentYear - 1) {
      score += 12;
      setReason(20, `Fresh ${title.year} Release`);
    }
    if (draftSignals.wantsTop + chatSignals.wantsTop > 0 && title.rating >= 8.0) {
      score += 14;
      setReason(24, `Critically Acclaimed • ${title.rating.toFixed(1)}★`);
    }

    // Personal taste affinity
    let bestUserGenre = '';
    let bestUserGenreWeight = 0;
    for (const g of title.genres) {
      const uw = userGenreAffinity.get(g) || 0;
      if (uw > 0) {
        score += Math.min(18, uw * 5.5);
        if (uw > bestUserGenreWeight) {
          bestUserGenreWeight = uw;
          bestUserGenre = g;
        }
      }
    }
    if (bestUserGenre && bestUserGenreWeight >= 1.5) {
      setReason(18, `For your ${bestUserGenre} vibe`, bestUserGenre);
    }

    if (moviePref > seriesPref + 1 && title.type === 'movie') score += 3;
    if (seriesPref > moviePref + 1 && title.type === 'series') score += 3;

    // Novelty penalty (de-prioritize already watched/saved titles unless explicitly queried)
    if (!hasExplicitDraftQuery) {
      if (watchedSet.has(title.id)) score -= 24;
      else if (listSet.has(title.id)) score -= 10;
    }

    scored.push({ title, score, reason, matchedTopic });
  }

  scored.sort((a, b) => b.score - a.score);

  // Diversity-aware top-N selection so the strip stays varied
  const selected: ChatRecommendationItem[] = [];
  const primaryGenreCounts = new Map<string, number>();
  const maxPerGenre = hasExplicitDraftQuery ? limit : 2;

  for (const item of scored) {
    if (selected.length >= limit) break;
    const primaryGenre = item.title.genres[0] || 'Other';
    const currentCount = primaryGenreCounts.get(primaryGenre) || 0;
    if (currentCount >= maxPerGenre && scored.length > limit * 2) {
      continue;
    }
    primaryGenreCounts.set(primaryGenre, currentCount + 1);
    selected.push(item);
  }

  // Backfill if diversity filter skipped too many
  if (selected.length < limit) {
    const pickedIds = new Set(selected.map((s) => s.title.id));
    for (const item of scored) {
      if (selected.length >= limit) break;
      if (!pickedIds.has(item.title.id)) {
        selected.push(item);
        pickedIds.add(item.title.id);
      }
    }
  }

  return selected;
}

export function toSharedRecommendation(
  title: Title,
  reason?: string,
): ChatSharedRecommendation {
  return {
    id: title.id,
    name: title.name,
    type: title.type,
    year: title.year,
    rating: title.rating,
    poster: title.poster || title.backdrop || null,
    reason: reason || null,
  };
}
