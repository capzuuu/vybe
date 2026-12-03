import { Capacitor } from '@capacitor/core';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  ChatReplyReference,
  ChatSharedRecommendation,
  GlobalChatMessage,
} from './chatRecommendationService';

export type ChatTransportMode = 'connecting' | 'websocket' | 'realtime' | 'offline';

export interface TypingPeer {
  sessionId: string;
  sender: string;
  expiresAt: number;
}

export interface OnlinePeer {
  sessionId: string;
  sender: string;
}

export interface GlobalChatSnapshot {
  mode: ChatTransportMode;
  messages: GlobalChatMessage[];
  lastLiveMessage: GlobalChatMessage | null;
  onlineCount: number;
  onlineUsers: OnlinePeer[];
  trendingTopics: string[];
  typingPeers: TypingPeer[];
  lastError: string | null;
}

export interface ChatViewerIdentity {
  userId?: string | null;
  sessionId?: string | null;
}

export interface ResolveReplyOwnershipOptions {
  viewer: ChatViewerIdentity;
  messageById?: ReadonlyMap<string, GlobalChatMessage>;
  parentMessage?: Pick<
    GlobalChatMessage,
    'user_id' | 'session_id' | 'is_authenticated' | 'sender'
  > | null;
}

interface OutgoingChatPayload {
  userId?: string | null;
  sender: string;
  avatar: number;
  isAuthenticated: boolean;
  text: string;
  recommendation?: ChatSharedRecommendation | null;
  replyTo?: ChatReplyReference | null;
}

interface GlobalChatDbRow {
  client_msg_id: string;
  session_id: string;
  user_id: string | null;
  sender: string;
  avatar: number | null;
  is_authenticated: boolean | null;
  text: string | null;
  recommendation: ChatSharedRecommendation | null;
  reply_to: ChatReplyReference | null;
  created_at: string;
}

const MAX_REPLY_JSON_BYTES = 540;

function normalizeIdentityId(value?: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 64) : null;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return unescape(encodeURIComponent(str)).length;
}

export function sanitizeReplyReference(raw?: unknown): ChatReplyReference | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim().slice(0, 80) : '';
  const sender =
    typeof record.sender === 'string'
      ? record.sender.replace(/\s+/g, ' ').trim().slice(0, 32)
      : '';
  if (!id || !sender) return null;

  let text =
    typeof record.text === 'string'
      ? record.text.replace(/\s+/g, ' ').trim().slice(0, 140)
      : '';
  const userId = normalizeIdentityId(record.user_id);
  const sessionId = normalizeIdentityId(record.session_id);

  const build = (previewText: string): ChatReplyReference => {
    const obj: ChatReplyReference = {
      id,
      sender,
      text: previewText,
    };
    if (userId) obj.user_id = userId;
    if (sessionId) obj.session_id = sessionId;
    return obj;
  };

  let sanitized = build(text);
  // Keep well under Postgres check constraint: octet_length(reply_to::text) <= 600
  while (text.length > 0 && utf8ByteLength(JSON.stringify(sanitized)) > MAX_REPLY_JSON_BYTES) {
    text = text.slice(0, Math.max(0, text.length - 12)).trimEnd();
    sanitized = build(text);
  }
  return sanitized;
}

/**
 * Determines whether a chat message belongs to the current viewer.
 * - Authenticated users: strictly compares authenticated user ID against message sender `user_id`.
 * - Guests (unauthenticated): never owns authenticated messages; matches own guest messages by `session_id`.
 */
export function isChatMessageOwnedByViewer(
  msg: Pick<GlobalChatMessage, 'user_id' | 'session_id' | 'is_authenticated'>,
  viewer: ChatViewerIdentity,
): boolean {
  const viewerUserId = normalizeIdentityId(viewer.userId);
  const viewerSessionId = normalizeIdentityId(viewer.sessionId);
  const msgUserId = normalizeIdentityId(msg.user_id);
  const msgSessionId = normalizeIdentityId(msg.session_id);

  if (viewerUserId) {
    return Boolean(msgUserId && msgUserId === viewerUserId);
  }

  if (msgUserId || msg.is_authenticated) {
    return false;
  }

  return Boolean(viewerSessionId && msgSessionId && msgSessionId === viewerSessionId);
}

/**
 * Determines whether the original message referenced by a `reply_to` quote belongs to the current viewer.
 */
export function isReplyTargetOwnedByViewer(
  replyTo: ChatReplyReference | null | undefined,
  options: ResolveReplyOwnershipOptions,
): boolean {
  if (!replyTo) return false;
  const { viewer, messageById, parentMessage } = options;

  // 1. Prefer authoritative identity from the loaded original message if available
  const referenced = messageById?.get(replyTo.id);
  if (referenced) {
    return isChatMessageOwnedByViewer(referenced, viewer);
  }

  // 2. Fall back to embedded sender identity stored on reply_to
  const replyUserId = normalizeIdentityId(replyTo.user_id);
  const replySessionId = normalizeIdentityId(replyTo.session_id);
  if (replyUserId || replySessionId) {
    return isChatMessageOwnedByViewer(
      {
        user_id: replyUserId,
        session_id: replySessionId || '',
        is_authenticated: Boolean(replyUserId),
      },
      viewer,
    );
  }

  // 3. Backwards compatibility for legacy rows that persisted sender: 'You' without user_id/session_id
  if (replyTo.sender === 'You' && parentMessage) {
    return isChatMessageOwnedByViewer(parentMessage, viewer);
  }

  return false;
}

/**
 * Resolves the display label for a quoted reply target ('You' if owned by current viewer, else real sender name).
 */
export function resolveReplySenderLabel(
  replyTo: ChatReplyReference | null | undefined,
  options: ResolveReplyOwnershipOptions,
): string {
  if (!replyTo) return 'Viewer';
  const { messageById, parentMessage } = options;

  if (isReplyTargetOwnedByViewer(replyTo, options)) {
    return 'You';
  }

  const referenced = messageById?.get(replyTo.id);
  if (referenced?.sender) {
    return referenced.sender;
  }

  // Legacy self-reply rows stored literal 'You'; for other viewers, show the replying author's name instead
  if (replyTo.sender === 'You') {
    return parentMessage?.sender || 'Viewer';
  }

  return replyTo.sender || 'Viewer';
}

const SESSION_KEY = 'vybe_global_chat_session_id';
const NICKNAME_KEY = 'vybe_global_chat_nickname';
const HISTORY_CACHE_KEY = 'vybe_global_chat_recent';
const DEFAULT_PROD_API_ORIGIN = 'https://vybe-k8e2.onrender.com';
const SUPABASE_PRESENCE_CHANNEL = 'vybe:global-chat-presence';
const SUPABASE_DB_CHANNEL = 'vybe:global-chat-db';
const DB_TABLE = 'global_chat_messages';
const MAX_LOCAL_MESSAGES = 80;

function safeGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Ignore restricted storage modes
  }
}

export function getChatSessionId(): string {
  const existing = safeGet(typeof window !== 'undefined' ? window.sessionStorage : undefined, SESSION_KEY);
  if (existing) return existing;
  const generated = `vybe-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
  safeSet(typeof window !== 'undefined' ? window.sessionStorage : undefined, SESSION_KEY, generated);
  return generated;
}

export function getGuestChatNickname(): string {
  const saved = safeGet(typeof window !== 'undefined' ? window.localStorage : undefined, NICKNAME_KEY);
  if (saved && saved.trim()) return saved.trim().slice(0, 28);
  const generated = `Viewer ${Math.floor(100 + Math.random() * 900)}`;
  safeSet(typeof window !== 'undefined' ? window.localStorage : undefined, NICKNAME_KEY, generated);
  return generated;
}

export function saveGuestChatNickname(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, 28) || getGuestChatNickname();
  safeSet(typeof window !== 'undefined' ? window.localStorage : undefined, NICKNAME_KEY, cleaned);
  return cleaned;
}

function normalizeIncomingMessage(raw: GlobalChatMessage): GlobalChatMessage {
  const userId = normalizeIdentityId(raw.user_id);
  return {
    id: raw.id,
    session_id: typeof raw.session_id === 'string' ? raw.session_id : '',
    user_id: userId,
    sender: typeof raw.sender === 'string' && raw.sender.trim() ? raw.sender.trim() : 'Viewer',
    avatar: typeof raw.avatar === 'number' ? raw.avatar : 0,
    is_authenticated: Boolean(raw.is_authenticated || userId),
    text: typeof raw.text === 'string' ? raw.text : '',
    recommendation: raw.recommendation || null,
    reply_to: sanitizeReplyReference(raw.reply_to),
    created_at: raw.created_at || new Date().toISOString(),
  };
}

function mergeReplyReference(
  existing?: ChatReplyReference | null,
  incoming?: ChatReplyReference | null,
): ChatReplyReference | null {
  const primary = incoming ?? existing ?? null;
  if (!primary) return null;
  const secondary = primary === incoming ? existing : incoming;

  const primarySender = primary.sender?.trim() || '';
  const secondarySender = secondary?.sender?.trim() || '';
  const sender =
    primarySender && primarySender !== 'You'
      ? primarySender
      : secondarySender && secondarySender !== 'You'
        ? secondarySender
        : primarySender || secondarySender || 'Viewer';

  const userId = normalizeIdentityId(primary.user_id) ?? normalizeIdentityId(secondary?.user_id);
  const sessionId =
    normalizeIdentityId(primary.session_id) ?? normalizeIdentityId(secondary?.session_id);

  return sanitizeReplyReference({
    id: primary.id,
    sender,
    text: primary.text || secondary?.text || '',
    user_id: userId,
    session_id: sessionId,
  });
}

function mergeChatMessage(
  existing: GlobalChatMessage,
  incoming: GlobalChatMessage,
): GlobalChatMessage {
  const userId = normalizeIdentityId(incoming.user_id) ?? normalizeIdentityId(existing.user_id);
  const replyTo = mergeReplyReference(existing.reply_to, incoming.reply_to);

  return {
    ...existing,
    ...incoming,
    session_id: incoming.session_id || existing.session_id,
    user_id: userId,
    is_authenticated: Boolean(incoming.is_authenticated || existing.is_authenticated || userId),
    sender: incoming.sender || existing.sender || 'Viewer',
    recommendation: incoming.recommendation ?? existing.recommendation ?? null,
    reply_to: replyTo,
    created_at: existing.created_at || incoming.created_at,
  };
}

function loadCachedMessages(): GlobalChatMessage[] {
  try {
    const raw = safeGet(typeof window !== 'undefined' ? window.sessionStorage : undefined, HISTORY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((m): m is GlobalChatMessage => Boolean(m && typeof m === 'object' && m.id))
          .map(normalizeIncomingMessage)
          .slice(-40)
      : [];
  } catch {
    return [];
  }
}

function persistCachedMessages(messages: GlobalChatMessage[]): void {
  try {
    safeSet(
      typeof window !== 'undefined' ? window.sessionStorage : undefined,
      HISTORY_CACHE_KEY,
      JSON.stringify(messages.slice(-40)),
    );
  } catch {
    // Ignore quota errors
  }
}

function mapDbRowToMessage(row: GlobalChatDbRow): GlobalChatMessage {
  const userId = normalizeIdentityId(row.user_id);
  return {
    id: row.client_msg_id,
    session_id: row.session_id,
    user_id: userId,
    sender: row.sender || 'Viewer',
    avatar: typeof row.avatar === 'number' ? row.avatar : 0,
    is_authenticated: Boolean(row.is_authenticated || userId),
    text: row.text || '',
    recommendation: row.recommendation || null,
    reply_to: sanitizeReplyReference(row.reply_to),
    created_at: row.created_at || new Date().toISOString(),
  };
}

function toWebSocketOrigin(httpOrigin: string): string {
  const trimmed = httpOrigin.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('wss://') || trimmed.startsWith('ws://')) return trimmed;
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice(8)}`;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice(7)}`;
  return `wss://${trimmed}`;
}

export function resolveChatWebSocketUrl(sessionId: string): string {
  const envWs = ((import.meta as any).env?.VITE_WS_BASE_URL || '').trim();
  if (envWs) {
    return `${toWebSocketOrigin(envWs)}/api/v1/chat/ws?session_id=${encodeURIComponent(sessionId)}`;
  }

  const envApi = ((import.meta as any).env?.VITE_API_BASE_URL || '').trim();
  if (envApi) {
    return `${toWebSocketOrigin(envApi)}/api/v1/chat/ws?session_id=${encodeURIComponent(sessionId)}`;
  }

  if (typeof window !== 'undefined' && !Capacitor.isNativePlatform()) {
    const host = window.location.hostname.toLowerCase();
    const isLocalDev =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('192.168.') ||
      host.startsWith('10.');
    if (isLocalDev) {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      return `${proto}://${window.location.host}/api/v1/chat/ws?session_id=${encodeURIComponent(sessionId)}`;
    }
  }

  return `${toWebSocketOrigin(DEFAULT_PROD_API_ORIGIN)}/api/v1/chat/ws?session_id=${encodeURIComponent(sessionId)}`;
}

type SnapshotListener = (snapshot: GlobalChatSnapshot) => void;

/**
 * Persistent Dual-Transport WebSocket + Distributed Presence Client:
 * - Always joins Supabase Realtime Presence CRDT (`vybe:global-chat-presence`) to compute
 *   accurate global online users across web tabs, browsers, and Android APK devices.
 * - Merges CRDT Presence session set with FastAPI WebSocket `online_sessions` (deduplicated union).
 * - Broadcasts live typing indicators over both FastAPI WS and Realtime Broadcast.
 * - Persists every chat message (including quoted `reply_to` and `recommendation`) in Supabase Postgres.
 */
export class GlobalChatClient {
  private readonly sessionId: string;
  private readonly listeners = new Set<SnapshotListener>();

  private ws: WebSocket | null = null;
  private presenceChannel: RealtimeChannel | null = null;
  private dbChangesChannel: RealtimeChannel | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private typingCleanupTimer: number | null = null;
  private reconnectAttempt = 0;
  private destroyed = false;
  private presenceSubscribed = false;
  private currentSender = 'Viewer';
  private lastTypingBroadcastAt = 0;
  private lastTypingState = false;

  // Deduplicated Presence sets from both transports
  private presencePeers = new Map<string, OnlinePeer>();
  private wsSessionIds = new Set<string>();

  private snapshot: GlobalChatSnapshot = {
    mode: 'connecting',
    messages: loadCachedMessages(),
    lastLiveMessage: null,
    onlineCount: 1,
    onlineUsers: [],
    trendingTopics: [],
    typingPeers: [],
    lastError: null,
  };

  private readonly handleBeforeUnload = () => {
    if (this.presenceChannel && this.presenceSubscribed) {
      void this.presenceChannel.untrack();
    }
  };

  constructor(initialSender?: string) {
    this.sessionId = getChatSessionId();
    this.currentSender = (initialSender || getGuestChatNickname()).trim().slice(0, 32) || 'Viewer';
  }

  public getSessionId(): string {
    return this.sessionId;
  }

  public getSnapshot(): GlobalChatSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(partial: Partial<GlobalChatSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((fn) => fn(this.snapshot));
  }

  private recomputePresence(): void {
    const merged = new Map<string, OnlinePeer>();

    // Always include current active client in the CRDT Presence view
    merged.set(this.sessionId, {
      sessionId: this.sessionId,
      sender: this.currentSender,
    });

    this.presencePeers.forEach((peer, sid) => {
      merged.set(sid, peer);
    });

    this.wsSessionIds.forEach((sid) => {
      if (!merged.has(sid)) {
        merged.set(sid, { sessionId: sid, sender: 'Viewer' });
      }
    });

    const onlineUsers = Array.from(merged.values());
    this.emit({
      onlineCount: Math.max(1, onlineUsers.length),
      onlineUsers,
    });
  }

  private syncPresenceFromChannel(channel: RealtimeChannel): void {
    const state = channel.presenceState() as Record<string, Array<Record<string, unknown>>>;
    const nextPeers = new Map<string, OnlinePeer>();

    for (const [key, metas] of Object.entries(state || {})) {
      if (!Array.isArray(metas) || metas.length === 0) continue;
      const latestMeta = metas[metas.length - 1] || {};
      const sid = typeof latestMeta.session_id === 'string' && latestMeta.session_id
        ? latestMeta.session_id
        : key;
      const sender = typeof latestMeta.sender === 'string' && latestMeta.sender.trim()
        ? latestMeta.sender.trim().slice(0, 32)
        : 'Viewer';
      nextPeers.set(sid, { sessionId: sid, sender });
    }

    this.presencePeers = nextPeers;
    this.recomputePresence();
  }

  public updatePresenceIdentity(sender: string): void {
    const cleaned = sender.trim().slice(0, 32) || 'Viewer';
    if (cleaned === this.currentSender) return;
    this.currentSender = cleaned;
    this.recomputePresence();

    if (this.presenceChannel && this.presenceSubscribed) {
      void this.presenceChannel
        .track({
          session_id: this.sessionId,
          sender: this.currentSender,
          online_at: new Date().toISOString(),
        })
        .catch(() => {});
    }
  }

  private appendMessage(rawMsg: GlobalChatMessage, isLiveIncoming = true): void {
    if (!rawMsg?.id) return;
    const msg = normalizeIncomingMessage(rawMsg);
    const existingIdx = this.snapshot.messages.findIndex((existing) => existing.id === msg.id);
    if (existingIdx !== -1) {
      const existing = this.snapshot.messages[existingIdx];
      const merged = mergeChatMessage(existing, msg);
      const metadataImproved =
        existing.user_id !== merged.user_id ||
        existing.is_authenticated !== merged.is_authenticated ||
        existing.reply_to?.user_id !== merged.reply_to?.user_id ||
        existing.reply_to?.session_id !== merged.reply_to?.session_id ||
        existing.reply_to?.sender !== merged.reply_to?.sender;
      if (!metadataImproved) {
        return;
      }
      const next = [...this.snapshot.messages];
      next[existingIdx] = merged;
      persistCachedMessages(next);
      this.emit({ messages: next });
      return;
    }
    const next = [...this.snapshot.messages, msg]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(-MAX_LOCAL_MESSAGES);
    persistCachedMessages(next);
    this.emit({
      messages: next,
      lastLiveMessage: isLiveIncoming ? msg : this.snapshot.lastLiveMessage,
      lastError: null,
    });
  }

  private mergeHistory(incoming: GlobalChatMessage[]): void {
    const byId = new Map<string, GlobalChatMessage>();
    for (const m of this.snapshot.messages) {
      if (m?.id) byId.set(m.id, normalizeIncomingMessage(m));
    }
    for (const m of incoming) {
      if (!m?.id) continue;
      const normalized = normalizeIncomingMessage(m);
      const existing = byId.get(normalized.id);
      byId.set(normalized.id, existing ? mergeChatMessage(existing, normalized) : normalized);
    }
    const merged = Array.from(byId.values())
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(-MAX_LOCAL_MESSAGES);
    persistCachedMessages(merged);
    this.emit({ messages: merged });
  }

  private updateTypingPeer(sessionId: string, sender: string, isTyping: boolean): void {
    if (!sessionId || sessionId === this.sessionId) return;
    const now = Date.now();
    const filtered = this.snapshot.typingPeers.filter(
      (p) => p.sessionId !== sessionId && p.expiresAt > now,
    );
    if (isTyping) {
      filtered.push({
        sessionId,
        sender: sender.trim().slice(0, 32) || 'Viewer',
        expiresAt: now + 3800,
      });
    }
    this.emit({ typingPeers: filtered });
  }

  public connect(): void {
    if (this.destroyed) return;

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.handleBeforeUnload);
    }

    if (this.typingCleanupTimer === null) {
      this.typingCleanupTimer = window.setInterval(() => {
        const now = Date.now();
        if (this.snapshot.typingPeers.some((p) => p.expiresAt <= now)) {
          this.emit({
            typingPeers: this.snapshot.typingPeers.filter((p) => p.expiresAt > now),
          });
        }
      }, 1200);
    }

    // 1. Load durable history from Postgres & listen for DB inserts
    void this.loadHistoryFromDatabase();
    this.subscribeToDatabaseInserts();

    // 2. Always join distributed Realtime Presence + Typing channel immediately
    this.connectPresenceChannel();

    // 3. Connect primary FastAPI WebSocket in parallel
    this.connectPrimaryWebSocket();
  }

  private async loadHistoryFromDatabase(): Promise<void> {
    if (this.destroyed || !isSupabaseConfigured()) return;
    try {
      const { data, error } = await supabase
        .from(DB_TABLE)
        .select(
          'client_msg_id, session_id, user_id, sender, avatar, is_authenticated, text, recommendation, reply_to, created_at',
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MAX_LOCAL_MESSAGES);

      if (this.destroyed || error || !Array.isArray(data)) return;
      const mapped = (data as GlobalChatDbRow[]).map(mapDbRowToMessage).reverse();
      if (mapped.length > 0) {
        this.mergeHistory(mapped);
      }
    } catch {
      // Non-fatal fallback
    }
  }

  private subscribeToDatabaseInserts(): void {
    if (this.destroyed || this.dbChangesChannel || !isSupabaseConfigured()) return;

    const channel = supabase
      .channel(SUPABASE_DB_CHANNEL)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: DB_TABLE },
        (payload) => {
          const row = payload.new as GlobalChatDbRow | undefined;
          if (!row?.client_msg_id) return;
          const mapped = mapDbRowToMessage(row);
          this.appendMessage(mapped, true);
          this.updateTypingPeer(mapped.session_id, mapped.sender, false);
        },
      )
      .subscribe();

    this.dbChangesChannel = channel;
  }

  private connectPresenceChannel(): void {
    if (this.destroyed || this.presenceChannel) return;
    if (!isSupabaseConfigured()) {
      this.recomputePresence();
      return;
    }

    const channel = supabase.channel(SUPABASE_PRESENCE_CHANNEL, {
      config: {
        broadcast: { self: false },
        presence: { key: this.sessionId },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        this.syncPresenceFromChannel(channel);
      })
      .on('presence', { event: 'join' }, () => {
        this.syncPresenceFromChannel(channel);
      })
      .on('presence', { event: 'leave' }, () => {
        this.syncPresenceFromChannel(channel);
      })
      .on('broadcast', { event: 'chat_message' }, ({ payload }) => {
        if (payload && typeof payload === 'object' && payload.id) {
          const msg = payload as GlobalChatMessage;
          this.appendMessage(msg, true);
          this.updateTypingPeer(msg.session_id, msg.sender, false);
        }
      })
      .on('broadcast', { event: 'chat_typing' }, ({ payload }) => {
        if (payload && typeof payload === 'object') {
          this.updateTypingPeer(
            String(payload.session_id || ''),
            String(payload.sender || 'Viewer'),
            Boolean(payload.is_typing),
          );
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          this.presenceSubscribed = true;
          try {
            await channel.track({
              session_id: this.sessionId,
              sender: this.currentSender,
              online_at: new Date().toISOString(),
            });
          } catch {
            // Presence track best-effort
          }
          this.syncPresenceFromChannel(channel);
          if (this.snapshot.mode !== 'websocket') {
            this.emit({ mode: 'realtime', lastError: null });
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.presenceSubscribed = false;
          if (this.snapshot.mode !== 'websocket') {
            this.emit({ mode: 'offline' });
          }
        }
      });

    this.presenceChannel = channel;
  }

  private async persistMessageToDatabase(message: GlobalChatMessage): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const authUserId = sessionData?.session?.user?.id ?? null;

      if (authUserId && message.user_id !== authUserId) {
        this.appendMessage(
          {
            ...message,
            user_id: authUserId,
            is_authenticated: true,
          },
          false,
        );
      }

      const { error } = await supabase.from(DB_TABLE).insert({
        client_msg_id: message.id,
        session_id: message.session_id,
        user_id: authUserId,
        sender: message.sender,
        avatar: message.avatar,
        is_authenticated: Boolean(authUserId),
        text: message.text,
        recommendation: message.recommendation ?? null,
        reply_to: sanitizeReplyReference(message.reply_to),
        created_at: message.created_at,
      });

      if (error && error.code !== '23505') {
        console.warn('Global chat persistence warning:', error.message);
      }
    } catch {
      // Non-fatal
    }
  }

  private applyWsPresence(onlineSessions: unknown): void {
    if (!Array.isArray(onlineSessions)) return;
    this.wsSessionIds = new Set(
      onlineSessions.filter((s): s is string => typeof s === 'string' && s.length > 0),
    );
    this.recomputePresence();
  }

  private connectPrimaryWebSocket(): void {
    if (this.destroyed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const wsUrl = resolveChatWebSocketUrl(this.sessionId);

    try {
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        if (this.destroyed) {
          socket.close();
          return;
        }
        this.reconnectAttempt = 0;
        this.emit({ mode: 'websocket', lastError: null });

        this.clearPingTimer();
        this.pingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data));
          if (!payload || typeof payload !== 'object') return;

          if (payload.type === 'history') {
            if (Array.isArray(payload.messages)) {
              this.mergeHistory(payload.messages);
            }
            this.applyWsPresence(payload.online_sessions);
            this.emit({
              trendingTopics: Array.isArray(payload.trending_topics) ? payload.trending_topics : [],
            });
          } else if (payload.type === 'presence') {
            this.applyWsPresence(payload.online_sessions);
            if (Array.isArray(payload.trending_topics)) {
              this.emit({ trendingTopics: payload.trending_topics });
            }
          } else if (payload.type === 'message' && payload.message) {
            this.appendMessage(payload.message as GlobalChatMessage, true);
            this.updateTypingPeer(payload.message.session_id, payload.message.sender, false);
            this.applyWsPresence(payload.online_sessions);
            if (Array.isArray(payload.trending_topics)) {
              this.emit({ trendingTopics: payload.trending_topics });
            }
          } else if (payload.type === 'typing') {
            this.updateTypingPeer(
              String(payload.session_id || ''),
              String(payload.sender || 'Viewer'),
              Boolean(payload.is_typing),
            );
          } else if (payload.type === 'error' && payload.message) {
            this.emit({ lastError: String(payload.message) });
          }
        } catch {
          // Ignore malformed frames
        }
      };

      socket.onerror = () => {
        // onclose handles mode switch and reconnect
      };

      socket.onclose = () => {
        this.clearPingTimer();
        this.ws = null;
        this.wsSessionIds.clear();
        if (this.destroyed) return;

        this.recomputePresence();
        if (this.presenceSubscribed) {
          this.emit({ mode: 'realtime' });
        } else {
          this.emit({ mode: 'offline' });
        }
        this.schedulePrimaryReconnect();
      };
    } catch {
      this.schedulePrimaryReconnect();
    }
  }

  private schedulePrimaryReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    const delayMs = Math.min(20000, 3000 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed) {
        this.connectPrimaryWebSocket();
      }
    }, delayMs);
  }

  public sendMessage(payload: OutgoingChatPayload): boolean {
    const text = payload.text.trim().slice(0, 360);
    const recommendation = payload.recommendation || null;
    const replyTo = sanitizeReplyReference(payload.replyTo);

    if (!text && !recommendation) return false;

    const sender = payload.sender.trim().slice(0, 32) || 'Viewer';
    const userId = payload.isAuthenticated ? normalizeIdentityId(payload.userId) : null;
    const message: GlobalChatMessage = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      session_id: this.sessionId,
      user_id: userId,
      sender,
      avatar: payload.avatar,
      is_authenticated: Boolean(payload.isAuthenticated && userId),
      text,
      recommendation,
      reply_to: replyTo,
      created_at: new Date().toISOString(),
    };

    // Optimistic local echo + durable Postgres persistence
    this.appendMessage(message, false);
    void this.persistMessageToDatabase(message);

    let sentRealtime = false;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'message',
          id: message.id,
          user_id: message.user_id,
          sender: message.sender,
          avatar: message.avatar,
          is_authenticated: message.is_authenticated,
          text: message.text,
          recommendation: message.recommendation,
          reply_to: message.reply_to,
        }),
      );
      sentRealtime = true;
    }

    if (this.presenceChannel && this.presenceSubscribed) {
      this.presenceChannel
        .send({
          type: 'broadcast',
          event: 'chat_message',
          payload: message,
        })
        .catch(() => {});
      sentRealtime = true;
    }

    if (sentRealtime || isSupabaseConfigured()) {
      return true;
    }

    this.emit({ lastError: 'Reconnecting to Global Chat…' });
    this.connectPrimaryWebSocket();
    return false;
  }

  public sendTyping(sender: string, isTyping: boolean): void {
    const now = Date.now();
    // Throttle redundant true pings to every 1.4s; always send state transitions immediately
    if (isTyping && this.lastTypingState && now - this.lastTypingBroadcastAt < 1400) {
      return;
    }
    if (!isTyping && !this.lastTypingState) {
      return;
    }

    this.lastTypingState = isTyping;
    this.lastTypingBroadcastAt = now;

    const cleanSender = sender.trim().slice(0, 32) || 'Viewer';

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'typing', sender: cleanSender, is_typing: isTyping }));
    }

    if (this.presenceChannel && this.presenceSubscribed) {
      this.presenceChannel
        .send({
          type: 'broadcast',
          event: 'chat_typing',
          payload: {
            session_id: this.sessionId,
            sender: cleanSender,
            is_typing: isTyping,
          },
        })
        .catch(() => {});
    }
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public disconnect(): void {
    this.destroyed = true;
    this.clearPingTimer();
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.handleBeforeUnload);
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.typingCleanupTimer !== null) {
      window.clearInterval(this.typingCleanupTimer);
      this.typingCleanupTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    if (this.presenceChannel) {
      try {
        if (this.presenceSubscribed) {
          void this.presenceChannel.untrack();
        }
        supabase.removeChannel(this.presenceChannel);
      } catch {
        // Ignore cleanup errors
      }
      this.presenceChannel = null;
      this.presenceSubscribed = false;
    }
    if (this.dbChangesChannel) {
      try {
        supabase.removeChannel(this.dbChangesChannel);
      } catch {
        // Ignore cleanup errors
      }
      this.dbChangesChannel = null;
    }
  }
}
