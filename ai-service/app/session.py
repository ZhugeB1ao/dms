"""Pure Python in-memory session store with per-key asyncio.Lock, LRU eviction, and TTL."""
import asyncio
import hashlib
import math
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Optional

from . import config as cfg


def parse_id(raw) -> Optional[str]:
    """Return canonical lowercase UUID string, or None when invalid."""
    try:
        text = str(uuid.UUID(raw))
    except (ValueError, TypeError, AttributeError):
        return None
    return text if text == raw.lower() else None


def key_for(session_id: str, user_id: int | str) -> str:
    """Namespace session key by verified user_id so distinct users never share history."""
    return f"{user_id}:{session_id}"


def digest(key: str) -> str:
    """Short 8-char fingerprint for safe logging without leaking raw IDs."""
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:8]


def _tokens(text: str) -> int:
    return math.ceil(len(text) / cfg.SESSION_CHARS_PER_TOKEN)


def _cut(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def _window(messages: list[dict]) -> list[tuple[str, str]]:
    """Return [(role, content)] capped by SESSION_MAX_TURNS and SESSION_MAX_HISTORY_TOKENS."""
    cap = min(cfg.SESSION_MESSAGE_MAX_CHARS, int(cfg.SESSION_MAX_HISTORY_TOKENS * cfg.SESSION_CHARS_PER_TOKEN / 2))
    items = [
        (m["role"], _cut(m["content"] or "", cap))
        for m in messages
        if m.get("role") in ("user", "assistant")
    ]
    items = items[-2 * cfg.SESSION_MAX_TURNS :]
    if items and items[0][0] == "assistant":
        items.pop(0)
    while items and sum(_tokens(text) + 4 for _, text in items) > cfg.SESSION_MAX_HISTORY_TOKENS:
        items = items[2:]
    return items


def _expired(message: dict) -> bool:
    ts = message.get("ts")
    return ts is not None and time.time() - ts > cfg.SESSION_TTL_S


@dataclass
class _Entry:
    messages: list[dict] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    used: float = 0.0
    users: int = 0


class Session:
    """Active locked session handle for a single request; call release() in finally."""

    def __init__(self, entry: _Entry):
        self._entry = entry
        self._released = False
        self.history = _window(entry.messages)
        last_reply = next((m for m in reversed(entry.messages) if m.get("role") == "assistant"), None)
        self.previous_was_clarify = bool(last_reply and last_reply.get("intent") == "clarify")

    async def add_turn(self, question: str, answer: str, intent: str = "rag") -> None:
        now = time.time()
        self._entry.messages.extend([
            {"role": "user", "content": question, "ts": now},
            {"role": "assistant", "content": answer, "ts": now, "intent": str(intent)},
        ])
        max_msgs = 2 * cfg.SESSION_MAX_TURNS
        if len(self._entry.messages) > max_msgs:
            self._entry.messages = self._entry.messages[-max_msgs:]

    def release(self) -> None:
        if not self._released:
            self._released = True
            self._entry.users -= 1
            self._entry.used = time.monotonic()
            self._entry.lock.release()


class SessionStore:
    def __init__(self):
        self._entries: OrderedDict[str, _Entry] = OrderedDict()

    async def open(self, key: str, reset: bool = False) -> Session:
        entry = self._entries.get(key)
        if entry is None:
            entry = self._entries[key] = _Entry()
        entry.users += 1
        self._entries.move_to_end(key)
        entry.used = time.monotonic()
        sess: Optional[Session] = None
        try:
            await self._evict()
            await entry.lock.acquire()
            try:
                if reset or (entry.messages and _expired(entry.messages[-1])):
                    entry.messages.clear()
                sess = Session(entry)
            finally:
                if sess is None:
                    entry.lock.release()
        finally:
            if sess is None:
                entry.users -= 1
        return sess

    async def _evict(self) -> None:
        now = time.monotonic()
        for key in list(self._entries):
            entry = self._entries.get(key)
            if entry is None or entry.users:
                continue
            over_ttl = now - entry.used > cfg.SESSION_TTL_S
            over_cap = len(self._entries) > cfg.SESSION_MAX_SESSIONS
            if not (over_ttl or over_cap):
                continue
            entry.users += 1
            try:
                async with entry.lock:
                    if entry.users == 1 and self._entries.get(key) is entry:
                        entry.messages.clear()
                        self._entries.pop(key, None)
            finally:
                entry.users -= 1


_store: Optional[SessionStore] = None
_store_lock = threading.Lock()


def get_store() -> SessionStore:
    global _store
    with _store_lock:
        if _store is None:
            _store = SessionStore()
        return _store


async def store() -> SessionStore:
    return get_store()
