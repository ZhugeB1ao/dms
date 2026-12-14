"""Groq LLM client with RPM/TPM rate limiter, backoff retries, and disk response cache."""
import hashlib
import json
import os
import random
import re
import threading
import time
from collections import deque

import groq
import httpx

from .. import config as cfg


class GroqError(RuntimeError):
    """Groq call failed after retries or exceeded rate limits."""


class RateLimiter:
    """Sliding 60s window rate limiter for RPM and TPM."""

    def __init__(self, rpm: int, tpm: int, clock=time.monotonic, sleep=time.sleep):
        self.rpm, self.tpm = rpm, tpm
        self._clock, self._sleep = clock, sleep
        self._events = deque()
        self._lock = threading.Lock()

    def acquire(self, tokens: int, max_wait: float | None = None):
        if tokens > self.tpm:
            raise GroqError(f"Estimated {tokens} tokens exceeds limit {self.tpm} TPM")
        max_wait = cfg.GROQ_MAX_WAIT_S if max_wait is None else max_wait
        deadline = self._clock() + max_wait
        while True:
            with self._lock:
                now = self._clock()
                while self._events and now - self._events[0][0] >= 60:
                    self._events.popleft()
                used = sum(e[1] for e in self._events)
                if len(self._events) < self.rpm and used + tokens <= self.tpm:
                    entry = [now, tokens]
                    self._events.append(entry)
                    return entry
                wait = 60 - (now - self._events[0][0])
            if now + wait > deadline:
                raise GroqError(f"Rate limit: no free slot within {max_wait:.0f}s")
            self._sleep(max(wait, 0.01))

    def settle(self, entry, actual_tokens: int) -> None:
        with self._lock:
            entry[1] = actual_tokens


def estimate_tokens(messages, max_tokens: int) -> int:
    chars = sum(len(m["content"]) for m in messages)
    return int(chars / cfg.GROQ_CHARS_PER_TOKEN) + max_tokens


def cache_key(model: str, messages, max_tokens: int | None = None) -> str:
    blob = json.dumps(
        {
            "model": model,
            "messages": messages,
            "reasoning_effort": cfg.GROQ_REASONING_EFFORT,
            "max_tokens": cfg.GROQ_MAX_TOKENS if max_tokens is None else max_tokens,
            "temperature": cfg.GROQ_TEMPERATURE,
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _cache_path(key: str) -> str:
    return os.path.join(cfg.GROQ_CACHE_DIR, f"{key}.json")


def _cache_get(key: str):
    try:
        with open(_cache_path(key), "r", encoding="utf-8") as f:
            return json.load(f)["answer"]
    except (OSError, ValueError, KeyError):
        return None


def _cache_put(key: str, model: str, answer: str) -> None:
    os.makedirs(cfg.GROQ_CACHE_DIR, exist_ok=True)
    tmp = _cache_path(key) + f".{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"model": model, "answer": answer}, f, ensure_ascii=False)
    os.replace(tmp, _cache_path(key))


def _retry_after(err) -> float:
    try:
        return float(err.response.headers.get("retry-after", 0))
    except (AttributeError, TypeError, ValueError):
        return 0.0


_client = None
_limiter = None
_singleton_lock = threading.Lock()


def _timeout(seconds: float) -> httpx.Timeout:
    return httpx.Timeout(seconds, connect=cfg.GROQ_CONNECT_TIMEOUT)


def get_client():
    global _client
    with _singleton_lock:
        if _client is None:
            _client = groq.Groq(
                api_key=cfg.GROQ_API_KEY,
                max_retries=0,
                timeout=_timeout(cfg.GROQ_TIMEOUT),
                http_client=groq.DefaultHttpxClient(
                    transport=httpx.HTTPTransport(
                        retries=cfg.GROQ_CONNECT_RETRIES,
                        limits=httpx.Limits(max_connections=100, max_keepalive_connections=20, keepalive_expiry=cfg.GROQ_KEEPALIVE_S),
                    )
                ),
            )
        return _client


def get_limiter() -> RateLimiter:
    global _limiter
    with _singleton_lock:
        if _limiter is None:
            _limiter = RateLimiter(cfg.GROQ_RPM, cfg.GROQ_TPM)
        return _limiter


def _check_config(client) -> str:
    model = cfg.GROQ_QWEN_MODEL
    if not model:
        raise KeyError("GROQ_QWEN_MODEL")
    if not (cfg.GROQ_API_KEY or client):
        raise KeyError("GROQ_API_KEY")
    return model


def _params(model: str, messages, max_tokens: int | None = None) -> dict:
    params = {
        "model": model,
        "messages": messages,
        "temperature": cfg.GROQ_TEMPERATURE,
        "max_tokens": cfg.GROQ_MAX_TOKENS if max_tokens is None else max_tokens,
    }
    if cfg.GROQ_REASONING_EFFORT:
        params["reasoning_effort"] = cfg.GROQ_REASONING_EFFORT
    return params


def _retry_error(last_error, retries: int | None = None) -> GroqError:
    retries = cfg.GROQ_MAX_RETRIES if retries is None else retries
    kind = "429 (rate limit)" if isinstance(last_error, groq.RateLimitError) else "timeout/connection"
    return GroqError(f"Groq {kind} error after {retries + 1} attempts: {last_error}")


def chat(messages, client=None, limiter=None, sleep=time.sleep, retries=None, timeout=None) -> str:
    model = _check_config(client)
    retries = cfg.GROQ_MAX_RETRIES if retries is None else retries

    key = cache_key(model, messages)
    cached = _cache_get(key)
    if cached is not None:
        return cached

    client = client or get_client()
    limiter = limiter or get_limiter()
    params = _params(model, messages)
    if timeout is not None:
        params["timeout"] = _timeout(timeout)

    estimate = estimate_tokens(messages, cfg.GROQ_MAX_TOKENS)
    last_error = None
    for attempt in range(retries + 1):
        entry = limiter.acquire(estimate, timeout)  # a caller with a short timeout must not queue longer than it
        backoff = min(cfg.GROQ_BACKOFF_MAX, cfg.GROQ_BACKOFF_BASE * 2 ** attempt) + random.uniform(0, 1)
        try:
            resp = client.chat.completions.create(**params)
        except groq.RateLimitError as e:
            last_error, delay = e, max(backoff, _retry_after(e))
        except groq.APIConnectionError as e:
            last_error, delay = e, backoff
        else:
            usage = getattr(resp, "usage", None)
            limiter.settle(entry, getattr(usage, "total_tokens", None) or estimate)
            text = resp.choices[0].message.content or ""
            text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
            if text:
                _cache_put(key, model, text)
            return text
        if attempt < retries:
            sleep(delay)

    raise _retry_error(last_error, retries) from last_error


class ThinkFilter:
    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self):
        self._buf, self._inside = "", False

    def feed(self, text: str) -> str:
        self._buf += text
        out = []
        while True:
            tag = self.CLOSE if self._inside else self.OPEN
            i = self._buf.find(tag)
            if i < 0:
                break
            if not self._inside:
                out.append(self._buf[:i])
            self._buf, self._inside = self._buf[i + len(tag) :], not self._inside
        keep = next((k for k in range(len(tag) - 1, 0, -1) if self._buf.endswith(tag[:k])), 0)
        if not self._inside:
            out.append(self._buf[: len(self._buf) - keep])
        self._buf = self._buf[len(self._buf) - keep :]
        return "".join(out)

    def flush(self) -> str:
        rest = "" if self._inside else self._buf
        self._buf = ""
        return rest


def _chunk_usage(chunk):
    usage = getattr(chunk, "usage", None) or getattr(getattr(chunk, "x_groq", None), "usage", None)
    return getattr(usage, "total_tokens", None)


def chat_stream(messages, client=None, limiter=None, sleep=time.sleep, max_tokens=None):
    model = _check_config(client)
    return _stream(model, messages, client, limiter, sleep, max_tokens=max_tokens)


def _stream(model: str, messages, client, limiter, sleep, max_tokens=None):
    effective_max_tokens = cfg.GROQ_MAX_TOKENS if max_tokens is None else max_tokens
    key = cache_key(model, messages, max_tokens=effective_max_tokens)
    cached = _cache_get(key)
    if cached is not None:
        yield cached
        return

    client = client or get_client()
    limiter = limiter or get_limiter()
    params = _params(model, messages, max_tokens=effective_max_tokens)

    estimate = estimate_tokens(messages, effective_max_tokens)
    last_error = None
    for attempt in range(cfg.GROQ_MAX_RETRIES + 1):
        entry = limiter.acquire(estimate)
        backoff = min(cfg.GROQ_BACKOFF_MAX, cfg.GROQ_BACKOFF_BASE * 2 ** attempt) + random.uniform(0, 1)
        stream, parts, total_tokens = None, [], None
        try:
            stream = client.chat.completions.create(**params, stream=True)
            think = ThinkFilter()
            for chunk in stream:
                total_tokens = _chunk_usage(chunk) or total_tokens
                piece = chunk.choices[0].delta.content if chunk.choices else None
                text = think.feed(piece) if piece else ""
                if not parts:
                    text = text.lstrip()
                if text:
                    parts.append(text)
                    yield text
            tail = think.flush()
            if not parts:
                tail = tail.lstrip()
            if tail:
                parts.append(tail)
                yield tail
        except (groq.RateLimitError, groq.APIConnectionError) as e:
            if parts:
                raise GroqError(f"Groq stream interrupted: {e}") from e
            last_error = e
            delay = max(backoff, _retry_after(e)) if isinstance(e, groq.RateLimitError) else backoff
        else:
            limiter.settle(entry, total_tokens or estimate)
            text = "".join(parts).strip()
            if text:
                _cache_put(key, model, text)
            return
        finally:
            if stream is not None:
                stream.close()
        if attempt < cfg.GROQ_MAX_RETRIES:
            sleep(delay)

    raise _retry_error(last_error) from last_error
