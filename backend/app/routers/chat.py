import re
import time
import uuid
from collections import Counter, deque
from typing import Any, Deque, Dict, List, Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.core.config import settings

router = APIRouter(prefix="/chat", tags=["chat"])

MAX_HISTORY_MESSAGES = 80
MAX_ACTIVE_CONNECTIONS = 500
MAX_MESSAGE_LENGTH = 360
MAX_SENDER_LENGTH = 32
RATE_LIMIT_MAX_MESSAGES = 6
RATE_LIMIT_WINDOW_SECONDS = 10.0

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_WHITESPACE_RE = re.compile(r"\s+")
_CLIENT_MSG_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,80}$")
_USER_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,64}$")

TOPIC_KEYWORDS: Dict[str, List[str]] = {
    "Action": ["action", "fight", "superhero", "marvel", "dc", "john wick", "explosive", "combat"],
    "Horror": ["horror", "scary", "ghost", "creepy", "zombie", "slasher", "haunted", "spooky"],
    "Sci-Fi": ["sci-fi", "scifi", "space", "alien", "cyberpunk", "future", "time travel", "interstellar"],
    "Comedy": ["comedy", "funny", "laugh", "hilarious", "sitcom", "romcom"],
    "Romance": ["romance", "romantic", "love", "heartbreak", "couple", "date night"],
    "K-Drama": ["kdrama", "k-drama", "korean", "korea", "seoul", "oppa"],
    "Anime": ["anime", "manga", "shonen", "isekai", "ghibli", "naruto", "one piece", "aot"],
    "Thriller": ["thriller", "suspense", "plot twist", "twist", "mystery", "detective", "mind-bending"],
    "Drama": ["drama", "emotional", "cry", "sad", "deep", "oscar"],
    "Crime": ["crime", "heist", "mafia", "gangster", "cartel", "murder"],
    "Fantasy": ["fantasy", "magic", "dragon", "wizard", "medieval"],
    "Documentary": ["documentary", "docu", "true story", "nature", "history"],
}


def _clean_text(raw: Any, max_len: int) -> str:
    if not isinstance(raw, str):
        return ""
    stripped = _CONTROL_CHAR_RE.sub("", raw)
    normalized = _WHITESPACE_RE.sub(" ", stripped).strip()
    return normalized[:max_len]


def _sanitize_poster_url(raw: Any) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    url = raw.strip()
    if not url or len(url) > 512:
        return None
    if url.startswith("https://") or (url.startswith("/") and not url.startswith("//")):
        return url
    return None


def _sanitize_recommendation(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    title_id = _clean_text(str(raw.get("id", "")), 64)
    name = _clean_text(str(raw.get("name", "")), 120)
    if not title_id or not name:
        return None

    media_type = "series" if raw.get("type") == "series" else "movie"
    year_val = raw.get("year")
    year = int(year_val) if isinstance(year_val, (int, float)) and 1900 <= int(year_val) <= 2100 else 0

    rating_val = raw.get("rating")
    rating = round(float(rating_val), 1) if isinstance(rating_val, (int, float)) and 0 <= float(rating_val) <= 10 else 0.0

    return {
        "id": title_id,
        "name": name,
        "type": media_type,
        "year": year,
        "rating": rating,
        "poster": _sanitize_poster_url(raw.get("poster")),
        "reason": _clean_text(str(raw.get("reason", "")), 64) or None,
    }


def _sanitize_user_id(raw: Any) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or not _USER_ID_RE.match(cleaned):
        return None
    return cleaned


def _sanitize_reply_to(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    msg_id = _clean_text(str(raw.get("id", "")), 80)
    sender = _clean_text(str(raw.get("sender", "")), MAX_SENDER_LENGTH)
    if not msg_id or not sender:
        return None
    text = _clean_text(str(raw.get("text", "")), 140)
    sanitized: Dict[str, Any] = {
        "id": msg_id,
        "sender": sender,
        "text": text,
    }
    reply_user_id = _sanitize_user_id(raw.get("user_id"))
    if reply_user_id:
        sanitized["user_id"] = reply_user_id
    reply_session_id = _clean_text(raw.get("session_id"), 64)
    if reply_session_id:
        sanitized["session_id"] = reply_session_id
    return sanitized


def _is_allowed_ws_origin(origin: Optional[str]) -> bool:
    if not origin:
        return True
    cleaned = origin.strip()
    if cleaned in settings.CORS_ORIGINS:
        return True
    if settings.CORS_ORIGIN_REGEX and re.match(settings.CORS_ORIGIN_REGEX, cleaned):
        return True
    return False


class GlobalChatManager:
    """In-memory WebSocket hub for Vybe Global Chat with bounded history and topic detection."""

    def __init__(self) -> None:
        self.connections: Dict[WebSocket, Dict[str, Any]] = {}
        self.history: Deque[Dict[str, Any]] = deque(maxlen=MAX_HISTORY_MESSAGES)

    def extract_trending_topics(self, limit: int = 4) -> List[str]:
        counts: Counter[str] = Counter()
        recent = list(self.history)[-25:]
        for msg in recent:
            haystack = (msg.get("text") or "").lower()
            rec = msg.get("recommendation")
            if isinstance(rec, dict):
                haystack = f"{haystack} {(rec.get('reason') or '').lower()} {(rec.get('name') or '').lower()}"
            for topic, keywords in TOPIC_KEYWORDS.items():
                if any(kw in haystack for kw in keywords):
                    counts[topic] += 1
        return [topic for topic, _ in counts.most_common(limit)]

    def get_online_sessions(self) -> List[str]:
        seen = {}
        for meta in self.connections.values():
            sid = meta.get("session_id")
            if sid:
                seen[sid] = True
        return list(seen.keys())

    async def connect(self, websocket: WebSocket, session_id: str) -> bool:
        if len(self.connections) >= MAX_ACTIVE_CONNECTIONS:
            await websocket.close(code=1013, reason="Global chat is temporarily at capacity")
            return False

        await websocket.accept()
        self.connections[websocket] = {
            "session_id": session_id,
            "timestamps": deque(maxlen=RATE_LIMIT_MAX_MESSAGES + 2),
        }

        online_sessions = self.get_online_sessions()
        await self._safe_send(
            websocket,
            {
                "type": "history",
                "messages": list(self.history),
                "online_count": len(online_sessions),
                "online_sessions": online_sessions,
                "trending_topics": self.extract_trending_topics(),
            },
        )
        await self.broadcast(
            {
                "type": "presence",
                "online_count": len(online_sessions),
                "online_sessions": online_sessions,
                "trending_topics": self.extract_trending_topics(),
            },
            exclude=websocket,
        )
        return True

    async def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.connections:
            self.connections.pop(websocket, None)
            online_sessions = self.get_online_sessions()
            await self.broadcast(
                {
                    "type": "presence",
                    "online_count": len(online_sessions),
                    "online_sessions": online_sessions,
                    "trending_topics": self.extract_trending_topics(),
                }
            )

    def check_rate_limit(self, websocket: WebSocket) -> bool:
        meta = self.connections.get(websocket)
        if not meta:
            return False
        now = time.monotonic()
        dq: Deque[float] = meta["timestamps"]
        while dq and now - dq[0] > RATE_LIMIT_WINDOW_SECONDS:
            dq.popleft()
        if len(dq) >= RATE_LIMIT_MAX_MESSAGES:
            return False
        dq.append(now)
        return True

    def record_message(self, message: Dict[str, Any]) -> None:
        self.history.append(message)

    async def _safe_send(self, websocket: WebSocket, payload: Dict[str, Any]) -> bool:
        try:
            if websocket.application_state != WebSocketState.CONNECTED:
                return False
            await websocket.send_json(payload)
            return True
        except Exception:
            return False

    async def broadcast(self, payload: Dict[str, Any], exclude: Optional[WebSocket] = None) -> None:
        dead: List[WebSocket] = []
        for ws in list(self.connections.keys()):
            if ws is exclude:
                continue
            ok = await self._safe_send(ws, payload)
            if not ok:
                dead.append(ws)
        for ws in dead:
            self.connections.pop(ws, None)


chat_manager = GlobalChatManager()


@router.get("/history")
async def get_chat_history():
    """Returns recent global chat history, live chatter count, and trending chat topics."""
    online_sessions = chat_manager.get_online_sessions()
    return {
        "messages": list(chat_manager.history),
        "online_count": len(online_sessions),
        "online_sessions": online_sessions,
        "trending_topics": chat_manager.extract_trending_topics(),
    }


@router.websocket("/ws")
async def global_chat_websocket(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    if not _is_allowed_ws_origin(origin):
        await websocket.close(code=1008, reason="Origin not allowed")
        return

    raw_session = websocket.query_params.get("session_id")
    session_id = _clean_text(raw_session or "", 64) or f"ws-{uuid.uuid4().hex[:12]}"

    connected = await chat_manager.connect(websocket, session_id)
    if not connected:
        return

    try:
        while True:
            data = await websocket.receive_json()
            if not isinstance(data, dict):
                continue

            event_type = data.get("type")

            if event_type == "ping":
                await chat_manager._safe_send(websocket, {"type": "pong"})
                continue

            if event_type == "typing":
                sender = _clean_text(data.get("sender") or "Viewer", MAX_SENDER_LENGTH) or "Viewer"
                await chat_manager.broadcast(
                    {
                        "type": "typing",
                        "session_id": session_id,
                        "sender": sender,
                        "is_typing": bool(data.get("is_typing")),
                    },
                    exclude=websocket,
                )
                continue

            if event_type == "message":
                if not chat_manager.check_rate_limit(websocket):
                    await chat_manager._safe_send(
                        websocket,
                        {
                            "type": "error",
                            "message": "Slow down — please wait a few seconds before sending again.",
                        },
                    )
                    continue

                text = _clean_text(data.get("text") or "", MAX_MESSAGE_LENGTH)
                recommendation = _sanitize_recommendation(data.get("recommendation"))
                reply_to = _sanitize_reply_to(data.get("reply_to"))
                if not text and not recommendation:
                    continue

                sender = _clean_text(data.get("sender") or "Viewer", MAX_SENDER_LENGTH) or "Viewer"
                avatar_raw = data.get("avatar", 0)
                avatar = int(avatar_raw) if isinstance(avatar_raw, (int, float)) and 0 <= int(avatar_raw) <= 20 else 0

                raw_msg_id = data.get("id")
                msg_id = (
                    raw_msg_id.strip()
                    if isinstance(raw_msg_id, str) and _CLIENT_MSG_ID_RE.match(raw_msg_id.strip())
                    else f"msg-{uuid.uuid4().hex[:12]}"
                )

                is_authenticated = bool(data.get("is_authenticated"))
                user_id = _sanitize_user_id(data.get("user_id")) if is_authenticated else None

                message = {
                    "id": msg_id,
                    "session_id": session_id,
                    "user_id": user_id,
                    "sender": sender,
                    "avatar": avatar,
                    "is_authenticated": is_authenticated,
                    "text": text,
                    "recommendation": recommendation,
                    "reply_to": reply_to,
                    "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                }

                chat_manager.record_message(message)
                online_sessions = chat_manager.get_online_sessions()
                await chat_manager.broadcast(
                    {
                        "type": "message",
                        "message": message,
                        "online_count": len(online_sessions),
                        "online_sessions": online_sessions,
                        "trending_topics": chat_manager.extract_trending_topics(),
                    }
                )
    except WebSocketDisconnect:
        await chat_manager.disconnect(websocket)
    except Exception:
        await chat_manager.disconnect(websocket)
