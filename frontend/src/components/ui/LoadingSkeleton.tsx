import './ui.css';

interface SkeletonProps {
  type?: 'hero' | 'row' | 'card' | 'grid' | 'page' | 'modal' | 'watch';
  count?: number;
}

export function LoadingSkeleton({ type = 'row', count = 6 }: SkeletonProps) {
  if (type === 'hero') {
    return (
      <div className="skeleton-hero" aria-label="Loading featured content...">
        <div className="skeleton skeleton-hero__backdrop" />
        <div className="skeleton-hero__content">
          <div className="skeleton skeleton-hero__title" />
          <div className="skeleton skeleton-hero__desc" />
          <div className="skeleton-hero__buttons">
            <div className="skeleton skeleton-hero__btn" />
            <div className="skeleton skeleton-hero__btn" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'page') {
    return (
      <div className="skeleton-page" aria-label="Loading page content...">
        {/* Full-bleed Hero Skeleton */}
        <div className="skeleton-hero">
          <div className="skeleton skeleton-hero__backdrop" />
          <div className="skeleton-hero__content">
            <div className="skeleton skeleton-hero__title" />
            <div className="skeleton skeleton-hero__desc" />
            <div className="skeleton-hero__buttons">
              <div className="skeleton skeleton-hero__btn" />
              <div className="skeleton skeleton-hero__btn" />
            </div>
          </div>
        </div>

        {/* Category Pills Strip */}
        <div className="skeleton-nav-strip">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton skeleton-nav-pill" />
          ))}
        </div>

        {/* 3 Content Rows */}
        <div className="skeleton-row-container">
          <div className="skeleton skeleton-row-title" />
          <div className="skeleton-row">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-card" />
            ))}
          </div>
        </div>

        <div className="skeleton-row-container">
          <div className="skeleton skeleton-row-title" />
          <div className="skeleton-row">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-card" />
            ))}
          </div>
        </div>

        <div className="skeleton-row-container">
          <div className="skeleton skeleton-row-title" />
          <div className="skeleton-row">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-card" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (type === 'modal') {
    return (
      <div className="skeleton-modal" aria-label="Loading title details...">
        <div className="skeleton skeleton-modal__hero" />
        <div className="skeleton-modal__content">
          <div className="skeleton skeleton-modal__title" />
          <div className="skeleton-modal__meta">
            <div className="skeleton skeleton-modal__meta-tag" />
            <div className="skeleton skeleton-modal__meta-tag" />
            <div className="skeleton skeleton-modal__meta-tag" />
          </div>
          <div className="skeleton-hero__buttons" style={{ marginTop: '0.4rem' }}>
            <div className="skeleton skeleton-hero__btn" />
            <div className="skeleton skeleton-hero__btn" style={{ width: '48px' }} />
          </div>
          <div className="skeleton-modal__desc">
            <div className="skeleton skeleton-modal__desc-line skeleton-modal__desc-line--full" />
            <div className="skeleton skeleton-modal__desc-line skeleton-modal__desc-line--long" />
            <div className="skeleton skeleton-modal__desc-line skeleton-modal__desc-line--short" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'watch') {
    return (
      <div className="watch-skeleton" aria-label="Loading stream player...">
        <div className="skeleton watch-skeleton__player" />
        <div className="watch-skeleton__info">
          <div className="skeleton watch-skeleton__title" />
          <div className="skeleton watch-skeleton__desc" />
        </div>
      </div>
    );
  }

  if (type === 'card') {
    return <div className="skeleton skeleton-card" />;
  }

  if (type === 'grid') {
    return (
      <div className="skeleton-grid">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="skeleton skeleton-card" />
        ))}
      </div>
    );
  }

  return (
    <div className="skeleton-row-container">
      <div className="skeleton skeleton-row-title" />
      <div className="skeleton-row">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="skeleton skeleton-card" />
        ))}
      </div>
    </div>
  );
}
