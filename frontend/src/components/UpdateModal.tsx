import React, { useEffect, useState } from 'react';
import {
  Download,
  AlertTriangle,
  Sparkles,
  CheckCircle2,
  X,
  ArrowRight,
  ShieldAlert,
} from 'lucide-react';
import {
  subscribeAppUpdate,
  dismissAppUpdate,
  downloadAppUpdate,
  isAppEligibleForUpdate,
  type AppUpdateState,
  getAppUpdateState,
} from '../services/updateService';
import { useToast } from '../contexts/ToastContext';
import { useLockBodyScroll } from '../hooks';
import vybeLogo from '../assets/vybe-logo.png';
import './update-modal.css';

export function UpdateModal() {
  // Strictly APK only: Never show update dialog on web browsers
  if (!isAppEligibleForUpdate()) {
    return null;
  }

  const [updateState, setUpdateState] = useState<AppUpdateState>(getAppUpdateState);
  const [downloading, setDownloading] = useState(false);
  const { showToast } = useToast();

  // Subscribe to live update state
  useEffect(() => {
    return subscribeAppUpdate((state) => {
      setUpdateState(state);
    });
  }, []);

  const isOpen = updateState.isOpen;
  const isMandatory = updateState.isMandatory;

  // Lock body scroll while modal is visible
  useLockBodyScroll(isOpen);

  // Keyboard navigation & escape handling
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!isMandatory) {
          dismissAppUpdate();
        } else {
          // In mandatory mode, escape does not close the dialog
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [isOpen, isMandatory]);

  if (!isOpen) {
    return null;
  }

  const handleUpdateClick = async () => {
    setDownloading(true);
    showToast('Opening download link for Vybe APK update…', { icon: 'check' });

    try {
      await downloadAppUpdate();
    } catch {
      showToast('Failed to open download link. Please check your internet connection.', {
        icon: 'info',
      });
    } finally {
      window.setTimeout(() => setDownloading(false), 2000);
    }
  };

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !isMandatory) {
      dismissAppUpdate();
    }
  };

  return (
    <div
      className={`update-modal-overlay ${isMandatory ? 'update-modal-overlay--mandatory' : ''}`}
      onClick={handleBackdropClick}
      data-force-update={isMandatory ? 'true' : 'false'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div
        className={`update-modal-card ${isMandatory ? 'update-modal-card--mandatory' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Optional dismiss button at top-right (strictly omitted for mandatory updates) */}
        {!isMandatory && (
          <button
            type="button"
            className="update-modal__close-btn"
            onClick={() => dismissAppUpdate()}
            aria-label="Dismiss update"
          >
            <X size={20} />
          </button>
        )}

        {/* Modal Header */}
        <div className="update-modal__header">
          <div className="update-modal__icon-wrap">
            <img src={vybeLogo} alt="Vybe" className="update-modal__logo" />
            {isMandatory ? (
              <span className="update-modal__status-badge update-modal__status-badge--mandatory">
                <AlertTriangle size={13} />
                <span>Mandatory Update</span>
              </span>
            ) : (
              <span className="update-modal__status-badge update-modal__status-badge--new">
                <span>New Update</span>
              </span>
            )}
          </div>

          <h2 id="update-modal-title" className="update-modal__title">
            {isMandatory ? 'Update Required to Continue' : updateState.title}
          </h2>

          <div className="update-modal__version-row">
            <span className="update-modal__version-tag update-modal__version-tag--current">
              v{updateState.currentVersion}
            </span>
            <ArrowRight size={13} className="update-modal__version-arrow" />
            <span className="update-modal__version-tag update-modal__version-tag--target">
              v{updateState.latestVersion}
            </span>
            {updateState.fileSize && (
              <span className="update-modal__file-size">&middot; {updateState.fileSize}</span>
            )}
          </div>
        </div>

        {/* Mandatory Warning Banner */}
        {isMandatory && (
          <div className="update-modal__mandatory-alert" role="alert">
            <ShieldAlert size={18} className="update-modal__alert-icon" />
            <p className="update-modal__alert-text">
              This version is no longer supported. Please update to continue streaming movies,
              series, and using live features.
            </p>
          </div>
        )}

        {/* Release Notes / What's New */}
        <div className="update-modal__body">
          <h3 className="update-modal__section-title">
            {isMandatory ? 'Important Improvements:' : "What's New in this version:"}
          </h3>

          <ul className="update-modal__notes-list">
            {updateState.releaseNotes.length > 0 ? (
              updateState.releaseNotes.map((note, index) => (
                <li key={index} className="update-modal__note-item">
                  <CheckCircle2 size={16} className="update-modal__note-icon" />
                  <span>{note}</span>
                </li>
              ))
            ) : (
              <li className="update-modal__note-item">
                <CheckCircle2 size={16} className="update-modal__note-icon" />
                <span>Streaming protocol upgrades and performance optimizations.</span>
              </li>
            )}
          </ul>
        </div>

        {/* Modal Actions */}
        <div className="update-modal__actions">
          <button
            type="button"
            className="update-modal__btn update-modal__btn--primary"
            onClick={handleUpdateClick}
            disabled={downloading}
          >
            <Download size={18} />
            <span>{downloading ? 'Opening Link…' : 'Update Now'}</span>
          </button>

          {!isMandatory && (
            <button
              type="button"
              className="update-modal__btn update-modal__btn--secondary"
              onClick={() => dismissAppUpdate()}
            >
              Later
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
