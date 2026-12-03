import React, { useEffect, useRef } from 'react';
import { ChevronDown, ListVideo, Play } from 'lucide-react';
import type { Episode, Season } from '../../types';

interface WatchEpisodesPanelProps {
  seasons: Season[];
  viewingSeason: number;
  currentSeason: number;
  currentEpisodeNum: number;
  episodes: Episode[];
  onChangeSeason: (seasonNumber: number) => void;
  onSelectEpisode: (episode: Episode) => void;
}

export function WatchEpisodesPanel({
  seasons,
  viewingSeason,
  currentSeason,
  currentEpisodeNum,
  episodes,
  onChangeSeason,
  onSelectEpisode,
}: WatchEpisodesPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // Smoothly keep the active playing episode visible inside the list without scrolling the outer page
  useEffect(() => {
    if (viewingSeason !== currentSeason) return;
    const list = listRef.current;
    if (!list) return;
    const activeEl = list.querySelector<HTMLElement>('.watch-ep-card.active');
    if (!activeEl) return;

    const listRect = list.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    if (itemRect.top < listRect.top || itemRect.bottom > listRect.bottom) {
      const targetTop =
        activeEl.offsetTop - list.offsetTop - list.clientHeight / 2 + activeEl.clientHeight / 2;
      list.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }, [currentSeason, currentEpisodeNum, viewingSeason, episodes.length]);

  return (
    <aside className="watch-episodes-panel" aria-label="Episodes">
      <div className="watch-episodes-panel__header">
        <div className="watch-episodes-panel__title-row">
          <div className="watch-episodes-panel__heading">
            <ListVideo size={17} />
            <h2>Episodes</h2>
            <span className="watch-episodes-panel__count">{episodes.length}</span>
          </div>

          <div className="watch-season-select-wrap">
            <select
              id="watch-season-dropdown"
              className="watch-season-select"
              value={viewingSeason}
              onChange={(e) => onChangeSeason(Number(e.target.value))}
              aria-label="Select Season"
            >
              {seasons.map((s) => (
                <option key={s.number} value={s.number}>
                  Season {s.number} ({s.episodes?.length || 0})
                </option>
              ))}
            </select>
            <ChevronDown size={14} className="watch-season-select-chevron" aria-hidden="true" />
          </div>
        </div>

        {seasons.length > 1 && (
          <div className="watch-season-tabs" role="tablist" aria-label="Seasons">
            {seasons.map((s) => {
              const isViewing = viewingSeason === s.number;
              const isPlayingSeason = currentSeason === s.number;
              return (
                <button
                  key={s.number}
                  type="button"
                  role="tab"
                  aria-selected={isViewing}
                  className={`watch-season-tab ${isViewing ? 'active' : ''} ${
                    isPlayingSeason ? 'watch-season-tab--playing' : ''
                  }`}
                  onClick={() => onChangeSeason(s.number)}
                >
                  <span>S{s.number}</span>
                  {isPlayingSeason && !isViewing && (
                    <span className="watch-season-tab__dot" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div ref={listRef} className="watch-episodes-panel__list">
        {episodes.length > 0 ? (
          episodes.map((ep) => {
            const isActive = ep.season === currentSeason && ep.number === currentEpisodeNum;
            return (
              <button
                key={ep.id}
                type="button"
                className={`watch-ep-card ${isActive ? 'active' : ''}`}
                onClick={() => onSelectEpisode(ep)}
                aria-current={isActive ? 'true' : undefined}
              >
                <div className="watch-ep-card__thumb-wrap">
                  {ep.still ? (
                    <img
                      src={ep.still}
                      alt={ep.name}
                      className="watch-ep-card__thumb"
                      loading="lazy"
                    />
                  ) : (
                    <div className="watch-ep-card__thumb watch-ep-card__thumb--empty">
                      <span>{ep.number}</span>
                    </div>
                  )}
                  <span className="watch-ep-card__overlay" aria-hidden="true">
                    <Play size={14} fill="currentColor" />
                  </span>
                  {isActive && <span className="watch-ep-card__playing">Playing</span>}
                </div>

                <div className="watch-ep-card__body">
                  <div className="watch-ep-card__top">
                    <span className="watch-ep-card__name">
                      {ep.number}. {ep.name || `Episode ${ep.number}`}
                    </span>
                    {ep.duration > 0 && (
                      <span className="watch-ep-card__dur">{ep.duration}m</span>
                    )}
                  </div>
                  {ep.synopsis && <p className="watch-ep-card__synopsis">{ep.synopsis}</p>}
                </div>
              </button>
            );
          })
        ) : (
          <div className="watch-episodes-panel__empty">
            No episodes found for Season {viewingSeason}.
          </div>
        )}
      </div>
    </aside>
  );
}
