import React from 'react';
import {
  Maximize,
  Minimize,
  SkipBack,
  SkipForward,
  RectangleHorizontal,
  Columns2,
  MessageSquare,
} from 'lucide-react';
import type { Episode, Title } from '../../types';

interface WatchPlayerStageProps {
  title: Title;
  embedUrl: string;
  iframeKey: number;
  iframeRef: React.RefObject<HTMLIFrameElement>;
  stageRef: React.RefObject<HTMLDivElement>;
  prevEpisode: Episode | null;
  nextEpisode: Episode | null;
  isFullscreen: boolean;
  isNativeFullscreen: boolean;
  theaterMode: boolean;
  chatOpen: boolean;
  hasSidebars: boolean;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onToggleTheater: () => void;
  onToggleChat: () => void;
  onToggleFullscreen: () => void;
  onIframeLoad?: () => void;
}

export function WatchPlayerStage({
  title,
  embedUrl,
  iframeKey,
  iframeRef,
  stageRef,
  prevEpisode,
  nextEpisode,
  isFullscreen,
  isNativeFullscreen,
  theaterMode,
  chatOpen,
  hasSidebars,
  onPrevEpisode,
  onNextEpisode,
  onToggleTheater,
  onToggleChat,
  onToggleFullscreen,
  onIframeLoad,
}: WatchPlayerStageProps) {
  const isSeries = title.type === 'series';

  return (
    <section className="watch-stage" aria-label="Video Player">
      <div className="watch-player-shell">
        <div
          ref={stageRef}
          className={`watch-player-frame ${isFullscreen ? 'watch-player-frame--fullscreen' : ''}`}
        >
          <iframe
            ref={iframeRef}
            key={`${embedUrl}-${iframeKey}`}
            src={embedUrl}
            className="watch-iframe"
            title={`${title.name} Player`}
            onLoad={onIframeLoad}
            allowFullScreen
            referrerPolicy="origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
          />

          {/* Quick exit button only when Vybe's native Capacitor fullscreen is active */}
          {isNativeFullscreen && (
            <button
              type="button"
              className="watch-native-exit-btn"
              onClick={onToggleFullscreen}
              aria-label="Exit Fullscreen"
              title="Exit Fullscreen"
            >
              <Minimize size={16} />
              <span>Exit</span>
            </button>
          )}
        </div>

        {/* Integrated Cinema Player Control Bar */}
        <div className="watch-action-bar" role="toolbar" aria-label="Player controls">
          <div className="watch-action-bar__left">
            {isSeries && (
              <>
                <button
                  type="button"
                  className="watch-player-btn watch-player-btn--transport"
                  onClick={onPrevEpisode}
                  disabled={!prevEpisode}
                  title={prevEpisode ? `Previous: ${prevEpisode.name}` : 'First Episode'}
                  aria-label={prevEpisode ? `Previous Episode: ${prevEpisode.name}` : 'No previous episode'}
                >
                  <SkipBack size={18} fill="currentColor" />
                  <span className="watch-player-btn__text">Prev</span>
                </button>

                <button
                  type="button"
                  className="watch-player-btn watch-player-btn--next"
                  onClick={onNextEpisode}
                  disabled={!nextEpisode}
                  title={nextEpisode ? `Next: ${nextEpisode.name}` : 'Last Episode'}
                  aria-label={nextEpisode ? `Next Episode: ${nextEpisode.name}` : 'No next episode'}
                >
                  <span className="watch-player-btn__text">Next Ep</span>
                  <SkipForward size={18} fill="currentColor" />
                </button>
              </>
            )}
          </div>

          <div className="watch-action-bar__right">
            <button
              type="button"
              className={`watch-player-btn watch-player-btn--icon watch-ctrl-btn--desktop-only ${
                chatOpen ? 'watch-player-btn--active' : ''
              }`}
              onClick={onToggleChat}
              title={chatOpen ? 'Hide Global Chat' : 'Show Global Chat'}
              aria-label={chatOpen ? 'Hide Global Chat' : 'Show Global Chat'}
              aria-pressed={chatOpen}
            >
              <MessageSquare size={18} />
            </button>

            {hasSidebars && (
              <button
                type="button"
                className={`watch-player-btn watch-player-btn--icon watch-ctrl-btn--desktop-only ${
                  theaterMode ? 'watch-player-btn--active' : ''
                }`}
                onClick={onToggleTheater}
                title={theaterMode ? 'Default View' : 'Theater Mode'}
                aria-label={theaterMode ? 'Default View' : 'Theater Mode'}
                aria-pressed={theaterMode}
              >
                {theaterMode ? <Columns2 size={18} /> : <RectangleHorizontal size={18} />}
              </button>
            )}

            <span className="watch-player-divider watch-ctrl-btn--desktop-only" aria-hidden="true" />

            <button
              type="button"
              className="watch-player-btn watch-player-btn--icon"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
