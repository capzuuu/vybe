import React from 'react';
import { ArrowLeft, Check, Plus, Share2, ThumbsUp } from 'lucide-react';
import type { Episode, Title } from '../../types';

interface WatchHeaderProps {
  title: Title;
  currentSeason: number;
  currentEpisodeNum: number;
  activeEpisode?: Episode;
  inList: boolean;
  liked: boolean;
  onBack: () => void;
  onToggleList: () => void;
  onToggleLike: () => void;
  onShare: () => void;
}

export function WatchHeader({
  title,
  currentSeason,
  currentEpisodeNum,
  activeEpisode,
  inList,
  liked,
  onBack,
  onToggleList,
  onToggleLike,
  onShare,
}: WatchHeaderProps) {
  const episodeLabel =
    title.type === 'series'
      ? `S${currentSeason} · E${currentEpisodeNum}${
          activeEpisode?.name && activeEpisode.name !== `Episode ${currentEpisodeNum}`
            ? ` — ${activeEpisode.name}`
            : ''
        }`
      : `${title.year} · ${title.quality}`;

  return (
    <header className="watch-header">
      <div className="watch-header__left">
        <button
          type="button"
          className="watch-icon-btn"
          onClick={onBack}
          aria-label="Back to browse"
          title="Back"
        >
          <ArrowLeft size={20} />
        </button>

        <div className="watch-header__titles">
          <h1 className="watch-header__name">{title.name}</h1>
          <span className="watch-header__meta">{episodeLabel}</span>
        </div>
      </div>

      <div className="watch-header__actions">
        <button
          type="button"
          className={`watch-header-btn ${inList ? 'watch-header-btn--active' : ''}`}
          onClick={onToggleList}
          title={inList ? 'Remove from My List' : 'Add to My List'}
          aria-label={inList ? 'Remove from My List' : 'Add to My List'}
          aria-pressed={inList}
        >
          {inList ? <Check size={16} /> : <Plus size={16} />}
          <span className="watch-btn-label">{inList ? 'In My List' : 'My List'}</span>
        </button>

        <button
          type="button"
          className={`watch-header-btn watch-header-btn--icon-sm ${liked ? 'watch-header-btn--active' : ''}`}
          onClick={onToggleLike}
          title={liked ? 'Unlike' : 'Like'}
          aria-label={liked ? 'Unlike' : 'Like'}
          aria-pressed={liked}
        >
          <ThumbsUp size={16} />
          <span className="watch-btn-label">{liked ? 'Liked' : 'Like'}</span>
        </button>

        <button
          type="button"
          className="watch-header-btn watch-header-btn--icon-sm"
          onClick={onShare}
          title="Recommend to Community"
          aria-label="Recommend to Community"
        >
          <Share2 size={16} />
          <span className="watch-btn-label">Share</span>
        </button>
      </div>
    </header>
  );
}
