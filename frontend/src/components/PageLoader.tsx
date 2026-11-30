import React from 'react';
import { LoadingSkeleton } from './ui/LoadingSkeleton';

export function PageLoader() {
  return (
    <div className="page page--loading" aria-label="Loading page content" role="status">
      <LoadingSkeleton type="page" />
    </div>
  );
}
