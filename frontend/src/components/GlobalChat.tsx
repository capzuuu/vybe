import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AtSign,
  CornerUpLeft,
  Edit2,
  Film,
  Loader2,
  Send,
  Star,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCatalog } from '../contexts/CatalogContext';
import { useProfiles } from '../contexts/ProfileContext';
import { useDetails } from '../contexts/UIContext';
import { useToast } from '../contexts/ToastContext';
import { useIsMobile, useLockBodyScroll } from '../hooks';
import {
  getKoreanMovies,
  getPopularKDramas,
  getTopRatedKDramas,
  searchTitlesLive,
} from '../services/catalogService';
import {
  toSharedRecommendation,
  type ChatReplyReference,
  type ChatSharedRecommendation,
  type GlobalChatMessage,
} from '../services/chatRecommendationService';
import {
  GlobalChatClient,
  getChatSessionId,
  getGuestChatNickname,
  isChatMessageOwnedByViewer,
  isReplyTargetOwnedByViewer,
  resolveReplySenderLabel,
  saveGuestChatNickname,
  type ChatViewerIdentity,
  type GlobalChatSnapshot,
  type TypingPeer,
} from '../services/globalChatService';
import type { Title } from '../types';
import './global-chat.css';

interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Lucide-style MessageCircleText icon (round chat bubble with crisp inner text lines).
 */
export function MessageCircleText({ size = 24, className }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
      <path d="M8 10h8" />
      <path d="M8 14h5" />
    </svg>
  );
}

const HIDDEN_ROUTE_PREFIXES = ['/watch', '/login', '/profiles', '/admin'];
const FAB_POS_STORAGE_KEY = 'vybe_global_chat_fab_pos';
const FAB_EDGE_MARGIN = 12;
const PANEL_EDGE_MARGIN = 16;
const REPLY_DRAG_THRESHOLD = 42;
const REPLY_DRAG_MAX = 68;
const MOBILE_DISMISS_DRAG_THRESHOLD = 85;
const MENTION_MAX_RESULTS = 8;

const MENTION_SEARCH_CACHE = new Map<string, Title[]>();
let cachedKDramaPool: Title[] | null = null;
let kdramaPoolPromise: Promise<Title[]> | null = null;

type MentionCategory = 'all' | 'movie' | 'series' | 'kdrama';

const MENTION_CATEGORIES: { id: MentionCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Movies' },
  { id: 'series', label: 'Series' },
  { id: 'kdrama', label: 'K-Drama' },
];

async function loadKDramaPool(): Promise<Title[]> {
  if (cachedKDramaPool) return cachedKDramaPool;
  if (kdramaPoolPromise) return kdramaPoolPromise;

  kdramaPoolPromise = Promise.allSettled([
    getPopularKDramas(),
    getTopRatedKDramas(),
    getKoreanMovies(),
  ])
    .then(([popRes, topRes, movRes]) => {
      const merged = [
        ...(popRes.status === 'fulfilled' ? popRes.value : []),
        ...(topRes.status === 'fulfilled' ? topRes.value : []),
        ...(movRes.status === 'fulfilled' ? movRes.value : []),
      ];
      const seen = new Set<string>();
      const deduped: Title[] = [];
      for (const item of merged) {
        if (item?.id && !seen.has(item.id)) {
          seen.add(item.id);
          deduped.push(item);
        }
      }
      if (deduped.length > 0) {
        cachedKDramaPool = deduped;
      }
      return deduped;
    })
    .finally(() => {
      kdramaPoolPromise = null;
    });

  return kdramaPoolPromise;
}

interface ActiveMention {
  start: number;
  end: number;
  query: string;
}

interface FabPosition {
  x: number;
  y: number;
}

interface AnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function getFabSize(): number {
  if (typeof window === 'undefined') return 56;
  return window.innerWidth <= 920 ? 52 : 56;
}

function getFloatingPanelSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 392, height: 620 };
  const width = Math.min(392, Math.max(280, window.innerWidth - PANEL_EDGE_MARGIN * 2));
  const maxHeight =
    window.innerWidth <= 920
      ? Math.min(560, window.innerHeight - 160)
      : Math.min(620, window.innerHeight - 96);
  return { width, height: Math.max(320, maxHeight) };
}

function clampPanelPosition(pos: FabPosition, width: number, height: number): FabPosition {
  if (typeof window === 'undefined') return pos;
  const maxX = Math.max(PANEL_EDGE_MARGIN, window.innerWidth - width - PANEL_EDGE_MARGIN);
  const maxY = Math.max(PANEL_EDGE_MARGIN, window.innerHeight - height - PANEL_EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(PANEL_EDGE_MARGIN, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(PANEL_EDGE_MARGIN, Math.round(pos.y))),
  };
}

function computePanelFromAnchor(anchor: AnchorRect): FabPosition {
  const { width, height } = getFloatingPanelSize();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const fabCenterX = anchor.left + anchor.width / 2;
  const fabCenterY = anchor.top + anchor.height / 2;

  const rawX = fabCenterX >= vw / 2 ? anchor.left + anchor.width - width : anchor.left;
  const rawY = fabCenterY >= vh / 2 ? anchor.top + anchor.height - height : anchor.top;

  return clampPanelPosition({ x: rawX, y: rawY }, width, height);
}

function clampFabPosition(pos: FabPosition): FabPosition {
  if (typeof window === 'undefined') return pos;
  const size = getFabSize();
  const maxX = Math.max(FAB_EDGE_MARGIN, window.innerWidth - size - FAB_EDGE_MARGIN);
  const maxY = Math.max(FAB_EDGE_MARGIN, window.innerHeight - size - FAB_EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(FAB_EDGE_MARGIN, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(FAB_EDGE_MARGIN, Math.round(pos.y))),
  };
}

function loadSavedFabPosition(): FabPosition | null {
  try {
    const raw = window.localStorage.getItem(FAB_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
      return clampFabPosition({ x: parsed.x, y: parsed.y });
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveFabPosition(pos: FabPosition): void {
  try {
    window.localStorage.setItem(FAB_POS_STORAGE_KEY, JSON.stringify(pos));
  } catch {
    // Ignore storage errors
  }
}

function formatMessageTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatTypingLabel(peers: TypingPeer[]): string {
  if (peers.length === 0) return '';
  if (peers.length === 1) return `${peers[0].sender} is typing`;
  if (peers.length === 2) return `${peers[0].sender} and ${peers[1].sender} are typing`;
  return `${peers[0].sender}, ${peers[1].sender} and ${peers.length - 2} other${peers.length - 2 > 1 ? 's' : ''
    } are typing`;
}

function buildReplyPreviewText(msg: GlobalChatMessage): string {
  if (msg.text && msg.text.trim()) {
    return msg.text.trim().slice(0, 140);
  }
  if (msg.recommendation?.name) {
    return `@${msg.recommendation.name}`;
  }
  return 'Message';
}

function isKoreanTitle(title: Title): boolean {
  const lang = (title.language || '').toUpperCase();
  return (
    lang === 'KO' ||
    lang === 'KOREAN' ||
    (Array.isArray(title.genres) && title.genres.some((g) => g.toLowerCase() === 'k-drama'))
  );
}

function isKDramaTitle(title: Title): boolean {
  return isKoreanTitle(title) && title.type === 'series';
}

function getTitleTypeLabel(title: Title): string {
  if (isKDramaTitle(title)) return 'K-Drama';
  if (isKoreanTitle(title) && title.type === 'movie') return 'K-Movie';
  return title.type === 'series' ? 'Series' : 'Movie';
}

function matchesMentionCategory(title: Title, category: MentionCategory): boolean {
  if (category === 'all') return true;
  if (category === 'movie') return title.type === 'movie';
  if (category === 'series') return title.type === 'series';
  if (category === 'kdrama') return isKoreanTitle(title);
  return true;
}

function buildMentionCardPayload(title: Title): ChatSharedRecommendation {
  const typeLabel = getTitleTypeLabel(title);
  const primaryGenre = Array.isArray(title.genres)
    ? title.genres.find((g) => g && g !== 'Movie' && g !== 'TV Show' && g !== typeLabel)
    : undefined;
  const reason = primaryGenre ? `${typeLabel} · ${primaryGenre}` : typeLabel;
  return toSharedRecommendation(title, reason);
}

function findActiveMention(
  text: string,
  cursorPos: number,
  attachedTitle: Title | null,
): ActiveMention | null {
  const safeCursor = Math.max(0, Math.min(text.length, cursorPos));
  const beforeCursor = text.slice(0, safeCursor);
  const match = beforeCursor.match(/(?:^|\s)@([^\n@]{0,50})$/);
  if (!match) return null;

  const atOffset = match[0].startsWith('@') ? 0 : 1;
  const start = beforeCursor.length - match[0].length + atOffset;
  const query = match[1];

  // Once a title is selected into "@TitleName ", don't re-open the picker while typing after it
  if (attachedTitle) {
    const lowerQuery = query.toLowerCase();
    const lowerName = attachedTitle.name.toLowerCase();
    if (lowerQuery === lowerName || lowerQuery.startsWith(`${lowerName} `)) {
      return null;
    }
  }

  return { start, end: safeCursor, query };
}

function rankMentionMatches(
  catalog: Title[],
  rawQuery: string,
  category: MentionCategory = 'all',
  limit = MENTION_MAX_RESULTS,
): Title[] {
  const q = rawQuery.trim().toLowerCase();
  const seen = new Set<string>();
  const unique: Title[] = [];
  for (const t of catalog) {
    if (t?.id && !seen.has(t.id) && matchesMentionCategory(t, category)) {
      seen.add(t.id);
      unique.push(t);
    }
  }

  if (!q) {
    if (category === 'kdrama') {
      return [...unique]
        .sort((a, b) => {
          const aSeries = isKDramaTitle(a) ? 1 : 0;
          const bSeries = isKDramaTitle(b) ? 1 : 0;
          if (aSeries !== bSeries) return bSeries - aSeries;
          return (b.popularity || 0) - (a.popularity || 0);
        })
        .slice(0, limit);
    }

    const sorted = [...unique].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    if (category !== 'all') {
      return sorted.slice(0, limit);
    }

    // In "All" mode with empty query, surface popular titles alongside top K-Dramas
    const topKDramas = sorted.filter((t) => isKDramaTitle(t)).slice(0, 3);
    const general = sorted.filter((t) => !topKDramas.some((k) => k.id === t.id)).slice(0, Math.max(0, limit - topKDramas.length));
    return [...general, ...topKDramas].slice(0, limit);
  }

  const isKDramaQuery =
    q === 'kdrama' ||
    q === 'k-drama' ||
    q === 'k drama' ||
    q === 'kdramas' ||
    q === 'korean' ||
    q === 'korea' ||
    q.startsWith('kdram') ||
    q.startsWith('k-dram');

  const scored: { title: Title; score: number }[] = [];
  for (const title of unique) {
    const name = (title.name || '').toLowerCase();
    let score = 0;

    if (name === q) {
      score += 120;
    } else if (name.startsWith(q)) {
      score += 75;
    } else if (name.split(/\s+/).some((word) => word.startsWith(q))) {
      score += 45;
    } else if (name.includes(q)) {
      score += 25;
    } else if (
      Array.isArray(title.genres) &&
      title.genres.some((g) => g.toLowerCase().includes(q))
    ) {
      score += 12;
    }

    if (isKDramaQuery && isKoreanTitle(title)) {
      score += isKDramaTitle(title) ? 90 : 65;
    }

    if (score > 0) {
      score += Math.min(10, (title.popularity || 0) * 0.002);
      scored.push({ title, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.title);
}

function renderMessageText(
  text: string,
  mentioned: ChatSharedRecommendation | null | undefined,
  onOpenTitle: (rec: { id: string }) => void,
): React.ReactNode {
  if (!mentioned?.name) return text;

  const target = `@${mentioned.name}`;
  const idx = text.toLowerCase().indexOf(target.toLowerCase());
  if (idx === -1) return text;

  const before = text.slice(0, idx);
  const matched = text.slice(idx, idx + target.length);
  const after = text.slice(idx + target.length);

  return (
    <>
      {before}
      <button
        type="button"
        className="global-chat-mention-inline"
        onClick={(e) => {
          e.stopPropagation();
          onOpenTitle(mentioned);
        }}
        title={`Open ${mentioned.name}`}
      >
        {matched}
      </button>
      {after}
    </>
  );
}

interface SwipeableChatMessageProps {
  msg: GlobalChatMessage;
  isOwn: boolean;
  quotedSenderLabel?: string;
  isQuotedOwn?: boolean;
  isHighlighted: boolean;
  onReply: (msg: GlobalChatMessage) => void;
  onOpenTitle: (rec: { id: string }) => void;
  onJumpToMessage: (messageId: string) => void;
  registerRowRef: (id: string, el: HTMLDivElement | null) => void;
}

function SwipeableChatMessage({
  msg,
  isOwn,
  quotedSenderLabel,
  isQuotedOwn = false,
  isHighlighted,
  onReply,
  onOpenTitle,
  onJumpToMessage,
  registerRowRef,
}: SwipeableChatMessageProps) {
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    axis: 'undecided' | 'horizontal' | 'vertical';
    lastOffset: number;
  } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    // Allow normal clicks on interactive cards / buttons inside message without hijacking
    if (target?.closest('button, a')) return;

    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      axis: 'undecided',
      lastOffset: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (g.axis === 'undecided') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dx > 8 && dx > Math.abs(dy) * 1.15) {
        g.axis = 'horizontal';
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
      } else {
        g.axis = 'vertical';
        return;
      }
    }

    if (g.axis !== 'horizontal') return;

    const nextOffset = Math.max(0, Math.min(REPLY_DRAG_MAX, dx * 0.72));
    g.lastOffset = nextOffset;
    setDragX(nextOffset);
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const reachedThreshold = g.axis === 'horizontal' && g.lastOffset >= REPLY_DRAG_THRESHOLD;
    gestureRef.current = null;
    setIsDragging(false);
    setDragX(0);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (reachedThreshold) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }
      onReply(msg);
    }
  };

  const replyReady = dragX >= REPLY_DRAG_THRESHOLD;
  const indicatorProgress = Math.min(1, dragX / REPLY_DRAG_THRESHOLD);

  return (
    <div
      ref={(el) => registerRowRef(msg.id, el)}
      className={`global-chat-msg-row ${isOwn ? 'global-chat-msg-row--own' : ''} ${isHighlighted ? 'global-chat-msg-row--highlight' : ''
        }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
    >
      {/* Left swipe-to-reply visual cue */}
      <div
        className={`global-chat-swipe-cue ${replyReady ? 'global-chat-swipe-cue--ready' : ''}`}
        style={{
          opacity: indicatorProgress,
          transform: `translate3d(${Math.min(18, dragX * 0.35)}px, -50%, 0) scale(${0.72 + indicatorProgress * 0.34
            })`,
        }}
        aria-hidden="true"
      >
        <CornerUpLeft size={14} />
      </div>

      <div
        className={`global-chat-msg ${isOwn ? 'global-chat-msg--own' : ''} ${isDragging ? 'global-chat-msg--dragging' : ''
          }`}
        style={dragX > 0 ? { transform: `translate3d(${dragX}px, 0, 0)` } : undefined}
      >
        <div className="global-chat-msg__head">
          <span className="global-chat-msg__sender">{isOwn ? 'You' : msg.sender}</span>
          <span className="global-chat-msg__time">{formatMessageTime(msg.created_at)}</span>
          <button
            type="button"
            className="global-chat-msg__reply-btn"
            onClick={() => onReply(msg)}
            aria-label={`Reply to ${isOwn ? 'your' : `${msg.sender}'s`} message`}
            title="Reply (or drag message right)"
          >
            <CornerUpLeft size={12} />
          </button>
        </div>

        {/* Quoted Reply Block */}
        {msg.reply_to && (
          <button
            type="button"
            className={`global-chat-reply-quote ${isOwn ? 'global-chat-reply-quote--own' : ''}`}
            data-quoted-own={isQuotedOwn ? 'true' : undefined}
            onClick={() => onJumpToMessage(msg.reply_to!.id)}
            title="Jump to original message"
          >
            <span className="global-chat-reply-quote__sender">
              {quotedSenderLabel || msg.reply_to.sender}
            </span>
            <span className="global-chat-reply-quote__text">{msg.reply_to.text}</span>
          </button>
        )}

        {msg.text && (
          <div className="global-chat-msg__bubble">
            {renderMessageText(msg.text, msg.recommendation, onOpenTitle)}
          </div>
        )}

        {msg.recommendation && (
          <button
            type="button"
            className="global-chat-shared-card"
            onClick={() => onOpenTitle(msg.recommendation!)}
          >
            {msg.recommendation.poster && (
              <img
                src={msg.recommendation.poster}
                alt={msg.recommendation.name}
                className="global-chat-shared-card__poster"
                loading="lazy"
              />
            )}
            <span className="global-chat-shared-card__body">
              <span className="global-chat-shared-card__tag">
                {msg.recommendation.reason ||
                  (msg.recommendation.type === 'series' ? 'Series' : 'Movie')}
              </span>
              <span className="global-chat-shared-card__title">{msg.recommendation.name}</span>
              <span className="global-chat-shared-card__meta">
                {msg.recommendation.reason?.startsWith('K-Drama')
                  ? 'K-Drama'
                  : msg.recommendation.reason?.startsWith('K-Movie')
                    ? 'K-Movie'
                    : msg.recommendation.type === 'series'
                      ? 'Series'
                      : 'Movie'}
                {msg.recommendation.year ? ` · ${msg.recommendation.year}` : ''}
                {msg.recommendation.rating > 0
                  ? ` · ★ ${msg.recommendation.rating.toFixed(1)}`
                  : ''}
              </span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface GlobalChatProps {
  /** Docked inline mode (used on the Watch page sidebar) instead of floating FAB/drawer. */
  embedded?: boolean;
  /** Optional close callback for embedded mode. */
  onClose?: () => void;
  /** Optional custom handler when a mentioned title card is clicked. */
  onSelectTitle?: (titleId: string) => void;
}

export function GlobalChat({ embedded = false, onClose, onSelectTitle }: GlobalChatProps = {}) {
  const location = useLocation();
  const isMobile = useIsMobile();
  const { user, isAuthenticated } = useAuth();
  const { activeProfile } = useProfiles();
  const { titles, getTitle, registerTitles } = useCatalog();
  const { openDetails } = useDetails();
  const { showToast } = useToast();

  const isHiddenRoute =
    !embedded &&
    HIDDEN_ROUTE_PREFIXES.some((prefix) => location.pathname.startsWith(prefix));

  const clientRef = useRef<GlobalChatClient | null>(null);
  const titlesRef = useRef(titles);
  titlesRef.current = titles;

  const [snapshot, setSnapshot] = useState<GlobalChatSnapshot>({
    mode: 'connecting',
    messages: [],
    lastLiveMessage: null,
    onlineCount: 1,
    onlineUsers: [],
    trendingTopics: [],
    typingPeers: [],
    lastError: null,
  });
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [attachedMention, setAttachedMention] = useState<Title | null>(null);
  const [dismissedMentionStart, setDismissedMentionStart] = useState<number | null>(null);
  const [mentionCategory, setMentionCategory] = useState<MentionCategory>('all');
  const [kdramaPool, setKDramaPool] = useState<Title[]>(() => cachedKDramaPool || []);
  const [isLoadingKDrama, setIsLoadingKDrama] = useState(false);
  const [remoteMentionResults, setRemoteMentionResults] = useState<Title[]>([]);
  const [isSearchingMentions, setIsSearchingMentions] = useState(false);
  const [activeMentionIdx, setActiveMentionIdx] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [guestName, setGuestName] = useState(getGuestChatNickname);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(guestName);
  const [replyingTo, setReplyingTo] = useState<ChatReplyReference | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Draggable Floating Chat Button state
  const [fabPos, setFabPos] = useState<FabPosition | null>(loadSavedFabPosition);
  const [isDraggingFab, setIsDraggingFab] = useState(false);
  const fabBtnRef = useRef<HTMLButtonElement | null>(null);
  const fabDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
    latestPos: FabPosition;
  } | null>(null);

  // Draggable & FAB-adapted Chat Window state
  const [panelPos, setPanelPos] = useState<FabPosition | null>(null);
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [mobileSheetDragY, setMobileSheetDragY] = useState(0);
  const panelRef = useRef<HTMLElement | null>(null);
  const panelDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    panelW: number;
    panelH: number;
    mobilePull: boolean;
    latestPullY: number;
  } | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mentionListRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const effectiveOpen = embedded || isOpen;
  const isOpenRef = useRef(effectiveOpen);
  isOpenRef.current = effectiveOpen;
  const lastSeenMessageIdRef = useRef<string | null>(null);

  useLockBodyScroll(!embedded && isOpen && isMobile);

  const currentUserId = isAuthenticated ? (user?.id ?? null) : null;
  const currentUserIdRef = useRef<string | null>(currentUserId);
  currentUserIdRef.current = currentUserId;

  const mySessionId = useMemo(() => getChatSessionId(), []);
  const viewerIdentity = useMemo<ChatViewerIdentity>(
    () => ({ userId: currentUserId, sessionId: mySessionId }),
    [currentUserId, mySessionId],
  );

  const messageById = useMemo(() => {
    const map = new Map<string, GlobalChatMessage>();
    for (const m of snapshot.messages) {
      map.set(m.id, m);
    }
    return map;
  }, [snapshot.messages]);

  const senderName = useMemo(() => {
    if (isAuthenticated) {
      const metaName =
        typeof user?.user_metadata?.full_name === 'string'
          ? user.user_metadata.full_name.trim()
          : '';
      return metaName || activeProfile?.name || user?.email?.split('@')[0] || 'Member';
    }
    return guestName;
  }, [isAuthenticated, user, activeProfile, guestName]);

  const senderNameRef = useRef(senderName);
  senderNameRef.current = senderName;

  // Keep dragged FAB and chat window inside viewport on resize / rotation
  useEffect(() => {
    const onResize = () => {
      setFabPos((prev) => (prev ? clampFabPosition(prev) : prev));
      setPanelPos((prev) => {
        if (!prev) return prev;
        const { width, height } = getFloatingPanelSize();
        return clampPanelPosition(prev, width, height);
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Connect global WebSocket + distributed Presence client cleanly (StrictMode-safe)
  useEffect(() => {
    const client = new GlobalChatClient(senderNameRef.current);
    clientRef.current = client;

    const unsubscribe = client.subscribe((next) => {
      setSnapshot(next);

      const latestLive = next.lastLiveMessage;
      if (!latestLive) return;

      if (isOpenRef.current) {
        lastSeenMessageIdRef.current = latestLive.id;
        return;
      }

      const isOwnLive = isChatMessageOwnedByViewer(latestLive, {
        userId: currentUserIdRef.current,
        sessionId: client.getSessionId(),
      });

      if (latestLive.id !== lastSeenMessageIdRef.current && !isOwnLive) {
        lastSeenMessageIdRef.current = latestLive.id;
        setUnreadCount((count) => Math.min(99, count + 1));
      }
    });

    client.connect();

    return () => {
      unsubscribe();
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      client.disconnect();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, []);

  // Keep Presence display name synced when user signs in, switches profile, or changes nickname
  useEffect(() => {
    clientRef.current?.updatePresenceIdentity(senderName);
  }, [senderName]);

  const closeChatDrawer = useCallback(() => {
    setMobileSheetDragY(0);
    if (embedded) {
      onClose?.();
      return;
    }
    setIsOpen(false);
  }, [embedded, onClose]);

  // @ Mention lookup (instant local catalog + live TMDB search for movies, series, K-Drama, anime)
  const activeMention = useMemo(
    () => findActiveMention(draft, cursorPos, attachedMention),
    [draft, cursorPos, attachedMention],
  );
  const mentionOpen =
    effectiveOpen && activeMention !== null && dismissedMentionStart !== activeMention.start;
  const mentionQuery = activeMention ? activeMention.query.trim() : '';

  // Clear stale dismissal when user moves to a different @ token or removes @
  useEffect(() => {
    if (activeMention === null && dismissedMentionStart !== null) {
      setDismissedMentionStart(null);
    } else if (
      activeMention !== null &&
      dismissedMentionStart !== null &&
      activeMention.start !== dismissedMentionStart
    ) {
      setDismissedMentionStart(null);
    }
  }, [activeMention, dismissedMentionStart]);

  // Lazily load & cache K-Drama catalog when chat opens so K-Dramas are always available in @ mentions
  useEffect(() => {
    if (!effectiveOpen || kdramaPool.length > 0) return;
    let cancelled = false;
    setIsLoadingKDrama(true);
    loadKDramaPool()
      .then((items) => {
        if (cancelled) return;
        if (items.length > 0) {
          setKDramaPool(items);
          registerTitles(items);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingKDrama(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveOpen, kdramaPool.length, registerTitles]);

  const mentionCatalog = useMemo(
    () => (kdramaPool.length > 0 ? [...titles, ...kdramaPool] : titles),
    [titles, kdramaPool],
  );

  const localMentionResults = useMemo(() => {
    if (!mentionOpen) return [];
    return rankMentionMatches(mentionCatalog, mentionQuery, mentionCategory, MENTION_MAX_RESULTS);
  }, [mentionOpen, mentionCatalog, mentionQuery, mentionCategory]);

  // Debounced live TMDB search so users can mention ANY movie, series, or K-Drama
  useEffect(() => {
    if (!mentionOpen || mentionQuery.length < 2) {
      setRemoteMentionResults([]);
      setIsSearchingMentions(false);
      return;
    }

    const cacheKey = mentionQuery.toLowerCase();
    const cached = MENTION_SEARCH_CACHE.get(cacheKey);
    if (cached) {
      setRemoteMentionResults(cached);
      setIsSearchingMentions(false);
      return;
    }

    let cancelled = false;
    setIsSearchingMentions(true);

    const timer = window.setTimeout(() => {
      searchTitlesLive(mentionQuery, titlesRef.current)
        .then((res) => {
          if (cancelled) return;
          const top = res.results.slice(0, 16);
          MENTION_SEARCH_CACHE.set(cacheKey, top);
          setRemoteMentionResults(top);
          if (top.length > 0) {
            registerTitles(top);
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteMentionResults([]);
        })
        .finally(() => {
          if (!cancelled) setIsSearchingMentions(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mentionOpen, mentionQuery, registerTitles]);

  const mentionResults = useMemo(() => {
    if (!mentionOpen) return [];
    if (!mentionQuery) return localMentionResults;
    const combined = [...localMentionResults, ...remoteMentionResults];
    return rankMentionMatches(combined, mentionQuery, mentionCategory, MENTION_MAX_RESULTS);
  }, [mentionOpen, mentionQuery, mentionCategory, localMentionResults, remoteMentionResults]);

  useEffect(() => {
    setActiveMentionIdx(0);
  }, [mentionQuery, mentionCategory, mentionOpen]);

  useEffect(() => {
    if (!mentionOpen) return;
    const activeEl = mentionListRef.current?.querySelector<HTMLElement>(
      `[data-mention-idx="${activeMentionIdx}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeMentionIdx, mentionOpen]);

  // Close mention popup, cancel reply, or close floating chat on Escape key
  useEffect(() => {
    if (!effectiveOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mentionOpen && activeMention) {
          setDismissedMentionStart(activeMention.start);
        } else if (replyingTo) {
          setReplyingTo(null);
        } else if (!embedded) {
          closeChatDrawer();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveOpen, embedded, mentionOpen, activeMention, replyingTo, closeChatDrawer]);

  // Auto-scroll to latest message when open (without scrolling outer page in embedded mode)
  useEffect(() => {
    if (!effectiveOpen) return;
    setUnreadCount(0);
    const latest = snapshot.messages[snapshot.messages.length - 1];
    if (latest) {
      lastSeenMessageIdRef.current = latest.id;
    }
    if (embedded) {
      const el = messagesContainerRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    } else {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [effectiveOpen, embedded, snapshot.messages.length]);

  const senderAvatar = activeProfile?.avatar ?? 0;

  const openChatDrawer = useCallback(
    (anchorOverride?: AnchorRect) => {
      if (!isMobile) {
        const size = getFabSize();
        const measured = fabBtnRef.current?.getBoundingClientRect();
        const anchor: AnchorRect = anchorOverride
          ? anchorOverride
          : measured && measured.width > 0
            ? { left: measured.left, top: measured.top, width: measured.width, height: measured.height }
            : fabPos
              ? { left: fabPos.x, top: fabPos.y, width: size, height: size }
              : {
                left: (typeof window !== 'undefined' ? window.innerWidth : 1280) - size - 24,
                top: (typeof window !== 'undefined' ? window.innerHeight : 800) - size - 24,
                width: size,
                height: size,
              };

        setPanelPos(computePanelFromAnchor(anchor));
      } else {
        setPanelPos(null);
      }

      setMobileSheetDragY(0);
      setIsOpen(true);
      setUnreadCount(0);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    },
    [fabPos, isMobile],
  );

  // Draggable FAB pointer handlers (works for mouse, touch, and Android APK WebView)
  const handleFabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const initialPos = { x: rect.left, y: rect.top };

    fabDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
      latestPos: initialPos,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handleFabPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fabDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      setIsDraggingFab(true);
    }

    if (drag.moved) {
      const clamped = clampFabPosition({
        x: drag.originX + dx,
        y: drag.originY + dy,
      });
      drag.latestPos = clamped;
      setFabPos(clamped);
    }
  };

  const handleFabPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fabDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const wasDragged = drag.moved;
    const finalPos = drag.latestPos;
    const rect = e.currentTarget.getBoundingClientRect();
    fabDragRef.current = null;
    setIsDraggingFab(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (wasDragged) {
      saveFabPosition(finalPos);
    } else {
      openChatDrawer({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    }
  };

  // Draggable Chat Window header handlers (free drag on desktop/tablet; swipe-down-to-close on mobile)
  const handlePanelHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input')) return;

    const panelEl = panelRef.current;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();

    panelDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      panelW: rect.width,
      panelH: rect.height,
      mobilePull: isMobile,
      latestPullY: 0,
    };
    setIsDraggingPanel(true);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handlePanelHeaderPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (drag.mobilePull) {
      const pullY = Math.max(0, dy);
      drag.latestPullY = pullY;
      setMobileSheetDragY(pullY);
      return;
    }

    const clamped = clampPanelPosition(
      { x: drag.originX + dx, y: drag.originY + dy },
      drag.panelW,
      drag.panelH,
    );
    setPanelPos(clamped);
  };

  const handlePanelHeaderPointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const shouldCloseMobile = drag.mobilePull && drag.latestPullY >= MOBILE_DISMISS_DRAG_THRESHOLD;
    panelDragRef.current = null;
    setIsDraggingPanel(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (shouldCloseMobile) {
      closeChatDrawer();
    } else if (drag.mobilePull) {
      setMobileSheetDragY(0);
    }
  };

  const handleDraftChange = useCallback(
    (value: string, nextCursor?: number) => {
      setDraft(value);
      setCursorPos(typeof nextCursor === 'number' ? nextCursor : value.length);
      const client = clientRef.current;
      if (!client) return;

      const hasText = value.trim().length > 0;
      client.sendTyping(senderName, hasText);
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      if (hasText) {
        typingTimerRef.current = window.setTimeout(() => {
          client.sendTyping(senderName, false);
        }, 2200);
      }
    },
    [senderName],
  );

  const handleSelectMention = useCallback(
    (title: Title) => {
      registerTitles([title]);
      const mentionText = `@${title.name}`;
      let nextDraft: string;
      let nextCursor: number;

      if (activeMention) {
        const before = draft.slice(0, activeMention.start);
        const after = draft.slice(activeMention.end);
        const spacer = after.startsWith(' ') ? '' : ' ';
        nextDraft = `${before}${mentionText}${spacer}${after}`;
        nextCursor = before.length + mentionText.length + 1;
      } else {
        const needsSpace = draft.length > 0 && !/\s$/.test(draft);
        nextDraft = `${draft}${needsSpace ? ' ' : ''}${mentionText} `;
        nextCursor = nextDraft.length;
      }

      setAttachedMention(title);
      setDismissedMentionStart(null);
      handleDraftChange(nextDraft, nextCursor);

      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [activeMention, draft, handleDraftChange, registerTitles],
  );

  const handleInsertAtTrigger = useCallback(() => {
    const el = inputRef.current;
    const pos = el?.selectionStart ?? draft.length;
    const before = draft.slice(0, pos);
    const after = draft.slice(pos);

    if (mentionOpen && activeMention && activeMention.query === '') {
      setDismissedMentionStart(activeMention.start);
      el?.focus();
      return;
    }

    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const inserted = `${needsSpace ? ' ' : ''}@`;
    const nextDraft = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;

    setDismissedMentionStart(null);
    handleDraftChange(nextDraft, nextCursor);

    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  }, [activeMention, draft, handleDraftChange, mentionOpen]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!mentionOpen || mentionResults.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveMentionIdx((prev) => (prev + 1) % mentionResults.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveMentionIdx((prev) => (prev - 1 + mentionResults.length) % mentionResults.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const chosen = mentionResults[activeMentionIdx] || mentionResults[0];
      if (chosen) {
        handleSelectMention(chosen);
      }
    }
  };

  const sendMessage = useCallback(
    (textToSend: string, mentionedTitle?: Title | null) => {
      const client = clientRef.current;
      if (!client) return;

      const trimmed = textToSend.trim();
      const chosenTitle = mentionedTitle ?? attachedMention;
      const attachedCard = chosenTitle ? buildMentionCardPayload(chosenTitle) : null;

      if (!trimmed && !attachedCard) return;

      const sent = client.sendMessage({
        userId: currentUserId,
        sender: senderName,
        avatar: senderAvatar,
        isAuthenticated: Boolean(isAuthenticated),
        text: trimmed || `@${attachedCard?.name ?? ''}`,
        recommendation: attachedCard,
        replyTo: replyingTo,
      });

      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      client.sendTyping(senderName, false);
      setDraft('');
      setCursorPos(0);
      setAttachedMention(null);
      setDismissedMentionStart(null);
      setReplyingTo(null);

      if (!sent) {
        showToast('Reconnecting to Global Chat…', { icon: 'info' });
      }
    },
    [attachedMention, currentUserId, isAuthenticated, replyingTo, senderAvatar, senderName, showToast],
  );

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(draft);
  };

  const handleOpenMentionedTitle = useCallback(
    (rec: { id: string }) => {
      if (onSelectTitle) {
        onSelectTitle(rec.id);
        return;
      }
      const matched = getTitle(rec.id);
      if (isMobile && !embedded) {
        closeChatDrawer();
      }
      openDetails(rec.id, matched);
    },
    [closeChatDrawer, embedded, getTitle, isMobile, onSelectTitle, openDetails],
  );

  const handleStartReply = useCallback((msg: GlobalChatMessage) => {
    setReplyingTo({
      id: msg.id,
      sender: msg.sender,
      text: buildReplyPreviewText(msg),
      user_id: msg.user_id ?? null,
      session_id: msg.session_id,
    });
    window.setTimeout(() => inputRef.current?.focus(), 40);
  }, []);

  const handleJumpToMessage = useCallback((messageId: string) => {
    const targetEl = rowRefs.current.get(messageId);
    if (!targetEl) return;
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
    }, 1400);
  }, []);

  const registerRowRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      rowRefs.current.set(id, el);
    } else {
      rowRefs.current.delete(id);
    }
  }, []);

  const handleSaveNickname = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = saveGuestChatNickname(nameInput);
    setGuestName(updated);
    setNameInput(updated);
    setEditingName(false);
    showToast(`Chat name set to ${updated}`, { icon: 'check' });
  };

  if (isHiddenRoute) return null;

  const isLive = snapshot.mode === 'websocket' || snapshot.mode === 'realtime';
  const statusLabel = isLive
    ? `${snapshot.onlineCount} online`
    : snapshot.mode === 'connecting'
      ? 'Connecting…'
      : 'Reconnecting…';

  const replyingToSenderLabel = useMemo(
    () =>
      replyingTo
        ? resolveReplySenderLabel(replyingTo, {
            viewer: viewerIdentity,
            messageById,
          })
        : '',
    [replyingTo, viewerIdentity, messageById],
  );

  const typingLabel = formatTypingLabel(snapshot.typingPeers);

  return (
    <>
      {/* Draggable Floating Global Chat Button (bounces every 10s when resting) */}
      {!embedded && !isOpen && (
        <div
          className={`global-chat-fab-anchor ${fabPos ? 'global-chat-fab-anchor--custom' : ''}`}
          style={fabPos ? { left: `${fabPos.x}px`, top: `${fabPos.y}px` } : undefined}
        >
          <button
            ref={fabBtnRef}
            type="button"
            className={`global-chat-fab ${isDraggingFab ? 'global-chat-fab--dragging' : 'global-chat-fab--bounce'
              }`}
            onPointerDown={handleFabPointerDown}
            onPointerMove={handleFabPointerMove}
            onPointerUp={handleFabPointerEnd}
            onPointerCancel={handleFabPointerEnd}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openChatDrawer();
              }
            }}
            aria-label={
              unreadCount > 0
                ? `Open Global Chat (${unreadCount} unread messages). Drag to reposition.`
                : 'Open Global Chat. Drag to reposition.'
            }
            title="Global Chat (drag anywhere to move)"
          >
            <MessageCircleText size={25} className="global-chat-fab__icon" />
            <span
              className={`global-chat-fab__status ${isLive ? 'global-chat-fab__status--live' : ''}`}
              aria-hidden="true"
            />
            {unreadCount > 0 && (
              <span className="global-chat-fab__badge" aria-hidden="true">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Draggable Floating or Embedded Global Chat Window */}
      {effectiveOpen && (
        <section
          ref={panelRef}
          className={`global-chat-panel ${embedded ? 'global-chat-panel--embedded' : ''} ${
            !embedded && !isMobile && panelPos ? 'global-chat-panel--positioned' : ''
          } ${!embedded && isDraggingPanel ? 'global-chat-panel--dragging' : ''}`}
          style={
            embedded
              ? undefined
              : !isMobile && panelPos
                ? {
                  left: `${panelPos.x}px`,
                  top: `${panelPos.y}px`,
                }
                : isMobile && mobileSheetDragY > 0
                  ? {
                    transform: `translate3d(0, ${mobileSheetDragY}px, 0)`,
                  }
                  : undefined
          }
          role={embedded ? 'complementary' : 'dialog'}
          aria-modal={embedded ? undefined : isMobile}
          aria-label="Vybe Global Chat"
        >
          {/* Header (free-drag in floating mode, static in embedded Watch sidebar) */}
          <header
            className={`global-chat-header ${!embedded && isDraggingPanel ? 'global-chat-header--dragging' : ''}`}
            onPointerDown={embedded ? undefined : handlePanelHeaderPointerDown}
            onPointerMove={embedded ? undefined : handlePanelHeaderPointerMove}
            onPointerUp={embedded ? undefined : handlePanelHeaderPointerEnd}
            onPointerCancel={embedded ? undefined : handlePanelHeaderPointerEnd}
            title={
              embedded
                ? undefined
                : isMobile
                  ? 'Pull down to close'
                  : 'Drag header to move chat window'
            }
          >
            {!embedded && isMobile && <span className="global-chat-sheet-grip" aria-hidden="true" />}

            <div className="global-chat-header__left">
              <span className="global-chat-header__icon-wrap">
                <MessageCircleText size={18} />
              </span>
              <div className="global-chat-header__titles">
                <h2 className="global-chat-header__name">Global Chat</h2>
                <div className="global-chat-header__meta">
                  <span
                    className={`global-chat-live-dot ${isLive ? 'global-chat-live-dot--on' : ''}`}
                  />
                  <Users size={11} aria-hidden="true" />
                  <span>{statusLabel}</span>
                </div>
              </div>
            </div>

            <div className="global-chat-header__actions">
              {!isAuthenticated && (
                <button
                  type="button"
                  className="global-chat-icon-btn"
                  onClick={() => {
                    setNameInput(guestName);
                    setEditingName((prev) => !prev);
                  }}
                  aria-label="Edit chat nickname"
                  title="Change nickname"
                >
                  <Edit2 size={15} />
                </button>
              )}

              {(!embedded || onClose) && (
                <button
                  type="button"
                  className="global-chat-icon-btn"
                  onClick={closeChatDrawer}
                  aria-label={embedded ? 'Hide Global Chat' : 'Close Global Chat'}
                  title={embedded ? 'Hide Chat' : 'Close'}
                >
                  <X size={17} />
                </button>
              )}
            </div>
          </header>

          {/* Optional Guest Nickname Editor */}
          {editingName && !isAuthenticated && (
            <form className="global-chat-nick-bar" onSubmit={handleSaveNickname}>
              <input
                type="text"
                className="global-chat-nick-input"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={28}
                placeholder="Enter your chat name…"
                aria-label="Chat nickname"
              />
              <button type="submit" className="global-chat-nick-save">
                Save
              </button>
            </form>
          )}

          {/* Error Notice */}
          {snapshot.lastError && (
            <div className="global-chat-error" role="status">
              {snapshot.lastError}
            </div>
          )}

          {/* Message Feed */}
          <div ref={messagesContainerRef} className="global-chat-messages" role="log" aria-live="polite">
            {snapshot.messages.length === 0 ? (
              <div className="global-chat-empty">
                <div className="global-chat-empty__icon">
                  <MessageCircleText size={26} />
                </div>
                <p className="global-chat-empty__title">Welcome to Vybe Global Chat</p>
                <p className="global-chat-empty__sub">
                  Chat in real time, drag any message right to reply, or type <strong>@</strong> to
                  mention any movie, series, or K-Drama.
                </p>
                <button
                  type="button"
                  className="global-chat-mention-cta"
                  onClick={handleInsertAtTrigger}
                >
                  <AtSign size={13} aria-hidden="true" />
                  <span>Mention a movie, series, or K-Drama</span>
                </button>
              </div>
            ) : (
              snapshot.messages.map((msg) => {
                const isOwn = isChatMessageOwnedByViewer(msg, viewerIdentity);
                const replyOptions = msg.reply_to
                  ? {
                      viewer: viewerIdentity,
                      messageById,
                      parentMessage: msg,
                    }
                  : null;
                const isQuotedOwn = replyOptions
                  ? isReplyTargetOwnedByViewer(msg.reply_to, replyOptions)
                  : false;
                const quotedSenderLabel = replyOptions
                  ? resolveReplySenderLabel(msg.reply_to, replyOptions)
                  : undefined;

                return (
                  <SwipeableChatMessage
                    key={msg.id}
                    msg={msg}
                    isOwn={isOwn}
                    quotedSenderLabel={quotedSenderLabel}
                    isQuotedOwn={isQuotedOwn}
                    isHighlighted={highlightedMsgId === msg.id}
                    onReply={handleStartReply}
                    onOpenTitle={handleOpenMentionedTitle}
                    onJumpToMessage={handleJumpToMessage}
                    registerRowRef={registerRowRef}
                  />
                );
              })
            )}
            <div ref={listEndRef} />
          </div>

          {/* Animated Typing Indicator */}
          {typingLabel && (
            <div className="global-chat-typing" role="status" aria-live="polite">
              <span className="global-chat-typing__dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="global-chat-typing__text">{typingLabel}</span>
            </div>
          )}

          {/* Active Reply Preview Bar */}
          {replyingTo && (
            <div className="global-chat-replying-bar">
              <div className="global-chat-replying-bar__accent" aria-hidden="true" />
              <div className="global-chat-replying-bar__body">
                <span className="global-chat-replying-bar__label">
                  Replying to <strong>{replyingToSenderLabel}</strong>
                </span>
                <span className="global-chat-replying-bar__text">{replyingTo.text}</span>
              </div>
              <button
                type="button"
                className="global-chat-replying-bar__cancel"
                onClick={() => setReplyingTo(null)}
                aria-label="Cancel reply"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Attached @ Mentioned Movie / Series Chip */}
          {attachedMention && (
            <div className="global-chat-attached-mention">
              {(attachedMention.poster || attachedMention.backdrop) && (
                <img
                  src={attachedMention.poster || attachedMention.backdrop}
                  alt={attachedMention.name}
                  className="global-chat-attached-mention__poster"
                />
              )}
              <div className="global-chat-attached-mention__body">
                <span className="global-chat-attached-mention__title">
                  @{attachedMention.name}
                </span>
                <span className="global-chat-attached-mention__meta">
                  {getTitleTypeLabel(attachedMention)}
                  {attachedMention.year ? ` · ${attachedMention.year}` : ''}
                  {attachedMention.rating > 0 ? ` · ★ ${attachedMention.rating.toFixed(1)}` : ''}
                </span>
              </div>
              <button
                type="button"
                className="global-chat-replying-bar__cancel"
                onClick={() => setAttachedMention(null)}
                aria-label={`Remove ${attachedMention.name} mention`}
                title="Remove attached title"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Composer + Floating @ Mention Search Popover */}
          <div className="global-chat-composer-wrap">
            {mentionOpen && (
              <div
                className="global-chat-mention-menu"
                role="listbox"
                aria-label="Mention a movie, series, or K-Drama"
              >
                <div className="global-chat-mention-menu__head">
                  <span className="global-chat-mention-menu__label">
                    {mentionQuery
                      ? `Results for "@${mentionQuery}"`
                      : 'Mention movie, series, or K-Drama'}
                  </span>
                  <span className="global-chat-mention-menu__status">
                    {isSearchingMentions || (mentionCategory === 'kdrama' && isLoadingKDrama) ? (
                      <>
                        <Loader2 size={11} className="global-chat-spin" aria-hidden="true" />
                        <span>{isSearchingMentions ? 'Searching…' : 'Loading…'}</span>
                      </>
                    ) : (
                      <span>{mentionQuery ? 'Catalog & TMDB' : 'Type any title'}</span>
                    )}
                  </span>
                </div>

                <div
                  className="global-chat-mention-tabs"
                  role="tablist"
                  aria-label="Filter mentions by category"
                >
                  {MENTION_CATEGORIES.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={mentionCategory === tab.id}
                      className={`global-chat-mention-tab ${
                        mentionCategory === tab.id ? 'global-chat-mention-tab--active' : ''
                      }`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setMentionCategory(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {mentionResults.length === 0 ? (
                  <div className="global-chat-mention-menu__empty">
                    {isSearchingMentions
                      ? `Searching for "${mentionQuery}"…`
                      : mentionCategory === 'kdrama' && isLoadingKDrama
                        ? 'Loading K-Dramas…'
                        : mentionQuery
                          ? `No ${
                              mentionCategory === 'kdrama'
                                ? 'K-Dramas'
                                : mentionCategory === 'movie'
                                  ? 'movies'
                                  : mentionCategory === 'series'
                                    ? 'series'
                                    : 'titles'
                            } found for "${mentionQuery}"`
                          : 'No titles available yet'}
                  </div>
                ) : (
                  <div ref={mentionListRef} className="global-chat-mention-menu__list">
                    {mentionResults.map((item, idx) => {
                      const isActive = idx === activeMentionIdx;
                      const typeLabel = getTitleTypeLabel(item);
                      const isKDramaBadge = typeLabel === 'K-Drama' || typeLabel === 'K-Movie';
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          data-mention-idx={idx}
                          className={`global-chat-mention-item ${
                            isActive ? 'global-chat-mention-item--active' : ''
                          }`}
                          onMouseEnter={() => setActiveMentionIdx(idx)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectMention(item)}
                        >
                          {(item.poster || item.backdrop) && (
                            <img
                              src={item.poster || item.backdrop}
                              alt={item.name}
                              className="global-chat-mention-item__poster"
                              loading="lazy"
                            />
                          )}
                          <span className="global-chat-mention-item__body">
                            <span className="global-chat-mention-item__title">{item.name}</span>
                            <span className="global-chat-mention-item__meta">
                              <span
                                className={`global-chat-mention-item__badge ${
                                  isKDramaBadge ? 'global-chat-mention-item__badge--kdrama' : ''
                                }`}
                              >
                                {item.type === 'series' ? (
                                  <Tv size={10} aria-hidden="true" />
                                ) : (
                                  <Film size={10} aria-hidden="true" />
                                )}
                                <span>{typeLabel}</span>
                              </span>
                              {item.year ? <span>· {item.year}</span> : null}
                              {item.rating > 0 ? (
                                <span className="global-chat-mention-item__rating">
                                  <Star size={10} fill="#facc15" color="#facc15" aria-hidden="true" />
                                  <span>{item.rating.toFixed(1)}</span>
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <form className="global-chat-composer" onSubmit={handleFormSubmit}>
              <button
                type="button"
                className={`global-chat-at-btn ${mentionOpen ? 'global-chat-at-btn--active' : ''}`}
                onClick={handleInsertAtTrigger}
                aria-label="Mention a movie, series, or K-Drama"
                title="Mention a movie, series, or K-Drama (@)"
              >
                <AtSign size={16} />
              </button>
              <input
                ref={inputRef}
                type="text"
                className="global-chat-input"
                value={draft}
                onChange={(e) =>
                  handleDraftChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
                }
                onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? draft.length)}
                onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? draft.length)}
                onKeyDown={handleInputKeyDown}
                onBlur={() => clientRef.current?.sendTyping(senderName, false)}
                placeholder={
                  replyingTo
                    ? `Reply to ${replyingToSenderLabel}…`
                    : `Type a message...`
                }
                maxLength={360}
                aria-label="Global chat message"
                aria-expanded={mentionOpen}
                aria-autocomplete="list"
              />
              <button
                type="submit"
                className="global-chat-send"
                disabled={!draft.trim() && !attachedMention}
                aria-label="Send message"
              >
                <Send size={16} />
              </button>
            </form>
          </div>
        </section>
      )}
    </>
  );
}
