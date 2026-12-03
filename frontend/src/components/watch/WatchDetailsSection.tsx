import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Play, Plus, Star } from 'lucide-react';
import { SmartImage } from '../ui/SmartImage';
import { formatLength } from '../../utils/format';
import type { Title } from '../../types';

interface WatchDetailsSectionProps {
  title: Title;
  similarTitles: Title[];
  isInList: (id: string) => boolean;
  onToggleListTitle: (title: Title) => void;
  onSelectTitle: (title: Title) => void;
}

export function WatchDetailsSection({
  title,
  similarTitles,
  isInList,
  onToggleListTitle,
  onSelectTitle,
}: WatchDetailsSectionProps) {
  const [expandedSynopsis, setExpandedSynopsis] = useState(false);
  const synopsisIsLong = (title.synopsis || '').length > 220;

  return (
    <div className="watch-below">
      {/* Title Details Card */}
      <section className="watch-details-card" aria-label="About this title">
        <div className="watch-details-card__main">
          <div className="watch-details-card__header">
            <h2 className="watch-details-card__title">{title.name}</h2>
            {title.tagline && <p className="watch-details-card__tagline">“{title.tagline}”</p>}
          </div>

          <div className="watch-details-card__meta">
            <span className="match">{title.match}% Match</span>
            {title.rating > 0 && (
              <span className="watch-rating-chip">
                <Star size={13} fill="#fbbf24" color="#fbbf24" />
                <span>{title.rating.toFixed(1)}</span>
              </span>
            )}
            <span>{title.year}</span>
            <span className="maturity">{title.maturity}</span>
            <span className="quality">{title.quality}</span>
            <span>{formatLength(title)}</span>
          </div>

          {title.genres.length > 0 && (
            <div className="watch-genre-chips">
              {title.genres.map((genre) => (
                <Link
                  key={genre}
                  to={`/search?q=${encodeURIComponent(genre)}`}
                  className="watch-genre-chip"
                >
                  {genre}
                </Link>
              ))}
            </div>
          )}

          {title.synopsis && (
            <div className="watch-synopsis-block">
              <p className={`watch-synopsis ${!expandedSynopsis && synopsisIsLong ? 'watch-synopsis--clamped' : ''}`}>
                {title.synopsis}
              </p>
              {synopsisIsLong && (
                <button
                  type="button"
                  className="watch-synopsis-toggle"
                  onClick={() => setExpandedSynopsis((prev) => !prev)}
                >
                  {expandedSynopsis ? 'Show less' : 'Read more'}
                </button>
              )}
            </div>
          )}
        </div>

        {(title.cast.length > 0 || title.creators.length > 0) && (
          <div className="watch-details-card__credits">
            {title.cast.length > 0 && (
              <div className="watch-credit-row">
                <span className="watch-credit-label">Cast:</span>
                <span className="watch-credit-value">{title.cast.join(', ')}</span>
              </div>
            )}
            {title.creators.length > 0 && (
              <div className="watch-credit-row">
                <span className="watch-credit-label">
                  {title.type === 'series' ? 'Creators:' : 'Director:'}
                </span>
                <span className="watch-credit-value">{title.creators.join(', ')}</span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* More Like This Section */}
      {similarTitles.length > 0 && (
        <section className="watch-related" aria-label="More Like This">
          <div className="watch-related__header">
            <h2 className="watch-related__heading">More Like This</h2>
          </div>

          <div className="watch-related__grid">
            {similarTitles.map((sim) => {
              const simSaved = isInList(sim.id);
              return (
                <article key={sim.id} className="watch-related-card">
                  <button
                    type="button"
                    className="watch-related-card__art"
                    onClick={() => onSelectTitle(sim)}
                    aria-label={`Watch ${sim.name}`}
                  >
                    <SmartImage
                      src={sim.backdrop || sim.poster}
                      alt={sim.name}
                      fallbackLabel={sim.name}
                      accent={sim.accent}
                    />
                    <span className="watch-related-card__play" aria-hidden="true">
                      <Play size={20} fill="#fff" />
                    </span>
                    <span className="watch-related-card__badge">{sim.year}</span>
                  </button>

                  <div className="watch-related-card__info">
                    <div className="watch-related-card__top">
                      <button
                        type="button"
                        className="watch-related-card__title"
                        onClick={() => onSelectTitle(sim)}
                      >
                        {sim.name}
                      </button>
                      <button
                        type="button"
                        className={`watch-related-card__add ${simSaved ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleListTitle(sim);
                        }}
                        title={simSaved ? 'Remove from My List' : 'Add to My List'}
                        aria-label={simSaved ? 'Remove from My List' : 'Add to My List'}
                      >
                        {simSaved ? <Check size={14} /> : <Plus size={14} />}
                      </button>
                    </div>

                    <div className="watch-related-card__meta">
                      <span className="match">{sim.match}% Match</span>
                      <span className="maturity">{sim.maturity}</span>
                      <span>{formatLength(sim)}</span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
