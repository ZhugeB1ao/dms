"""LLM intent router using Gemini REST API with fail-open fallback to RAG."""
import asyncio
import hashlib
import json
import re
import time
from collections import OrderedDict, deque
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, Field

from .. import config as cfg
from .. import texts
from . import guard, small_talk
from .small_talk import Intent

ROUTER_PROMPT_VERSION = "3"


class RouteDecision(BaseModel):
    intent: Literal["rag", "off_topic", "clarify", "greeting", "thanks", "goodbye", "capability", "meta", "injection"]
    confidence: float = Field(ge=0, le=1)
    standalone_query: str | None
    missing: Literal["topic", "time"] | None


class RouterError(Exception):
    def __init__(self, kind: str):
        super().__init__(kind)
        self.kind = kind


ROUTER_PROMPT = texts.read_text("router_prompt.txt")
_EXAMPLES_DIR = Path(__file__).parent / "examples"
_CLARIFY_TEXT_REF = re.compile(r"\{(CLARIFY_ANSWER_\w+)\}")


def _history_text(text: str) -> str:
    ref = _CLARIFY_TEXT_REF.fullmatch(text)
    return getattr(cfg, ref.group(1)) if ref else text


def _load_examples(directory: Path = _EXAMPLES_DIR):
    examples = []
    for path in sorted(directory.glob("*.jsonl")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            try:
                e = json.loads(line)
                history = [(role, _history_text(text)) for role, text in e.get("history", [])]
                decision = {
                    "intent": e["intent"],
                    "confidence": e["confidence"],
                    "standalone_query": e.get("query"),
                    "missing": e.get("missing"),
                }
                examples.append((bool(e.get("previous_was_clarify")), history, e["question"], decision))
            except (ValueError, KeyError, TypeError, AttributeError) as err:
                raise ValueError(f"{path.name}:{number}: invalid router example ({type(err).__name__}: {err})") from err
    if not examples:
        raise ValueError(f"no router examples found in {directory}")
    return examples


_EXAMPLES = _load_examples()


def _clip(text: str, limit: int) -> str:
    text = " ".join(guard.neutralize(text).split())
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def render_input(question: str, history, previous_was_clarify: bool) -> str:
    lines = "".join(
        f"{role}: {_clip(text, cfg.ROUTER_HISTORY_MSG_CHARS)}\n"
        for role, text in history[-2 * cfg.ROUTER_HISTORY_TURNS :]
    )
    block = f"<history>\n{lines}</history>\n" if lines else ""
    return (
        f"previous_was_clarify: {'true' if previous_was_clarify else 'false'}\n"
        f"{block}<question>\n{guard.neutralize(question)}\n</question>"
    )


def _examples_block() -> str:
    return "\n\n".join(
        f"{render_input(q, hist, prev)}\noutput: {json.dumps(out, ensure_ascii=False)}"
        for prev, hist, q, out in _EXAMPLES
    )


SYSTEM_PROMPT = ROUTER_PROMPT + "\n" + _examples_block()


def build_messages(question: str, history, previous_was_clarify: bool) -> list[dict]:
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": render_input(guard.normalize_question(question), history, previous_was_clarify)},
    ]


def _body(messages: list[dict]) -> dict:
    system, user = messages[0]["content"], messages[1]["content"]
    return {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {
            "temperature": 0,
            "maxOutputTokens": cfg.ROUTER_MAX_TOKENS,
            "responseMimeType": "application/json",
            "responseJsonSchema": RouteDecision.model_json_schema(),
            "thinkingConfig": {
                "thinkingLevel": "minimal" if cfg.ROUTER_REASONING_EFFORT == "none" else cfg.ROUTER_REASONING_EFFORT
            },
        },
    }


_REAL_ASYNC_CLIENT = httpx.AsyncClient
_http_client: httpx.AsyncClient | None = None
_http_client_loop: asyncio.AbstractEventLoop | None = None


def _get_http_client() -> tuple[httpx.AsyncClient, bool]:
    global _http_client, _http_client_loop
    if httpx.AsyncClient is not _REAL_ASYNC_CLIENT:
        return httpx.AsyncClient(timeout=None), True
    loop = asyncio.get_running_loop()
    if _http_client is None or _http_client.is_closed or _http_client_loop is not loop:
        _http_client = httpx.AsyncClient(
            timeout=None,
            limits=httpx.Limits(max_keepalive_connections=8, max_connections=16),
        )
        _http_client_loop = loop
    return _http_client, False


async def close() -> None:
    global _http_client, _http_client_loop
    client, _http_client = _http_client, None
    _http_client_loop = None
    if client is not None and not client.is_closed:
        await client.aclose()


async def _complete(messages: list[dict]) -> tuple[str, str]:
    if not (cfg.GEMINI_API_KEY and cfg.ROUTER_MODEL):
        raise RouterError("unconfigured")
    client, should_close = _get_http_client()
    try:
        for _ in range(cfg.ROUTER_MAX_RETRIES + 1):
            try:
                async with asyncio.timeout(cfg.ROUTER_TIMEOUT_S):
                    resp = await client.post(
                        cfg.GEMINI_URL.format(cfg.ROUTER_MODEL),
                        json=_body(messages),
                        headers={"x-goog-api-key": cfg.GEMINI_API_KEY or ""},
                    )
                resp.raise_for_status()
                break
            except httpx.HTTPStatusError as e:
                if e.response.status_code < 500:
                    raise
                err = e
            except (TimeoutError, httpx.TransportError) as e:
                err = e
        else:
            raise err
    finally:
        if should_close:
            await client.aclose()
    data = resp.json()
    parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
    return "".join(p.get("text", "") for p in parts if not p.get("thought")), data.get("modelVersion") or cfg.ROUTER_MODEL


_calls: deque[float] = deque()


def _acquire() -> bool:
    now = time.monotonic()
    while _calls and now - _calls[0] >= 60:
        _calls.popleft()
    if len(_calls) >= cfg.ROUTER_RPM:
        return False
    _calls.append(now)
    return True


_cache: OrderedDict[str, tuple[float, RouteDecision]] = OrderedDict()


def _cache_key(question: str) -> str:
    blob = json.dumps([ROUTER_PROMPT_VERSION, cfg.ROUTER_MODEL, question])
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _cache_get(key: str):
    item = _cache.get(key)
    if item is None:
        return None
    if item[0] < time.monotonic():
        del _cache[key]
        return None
    _cache.move_to_end(key)
    return item[1]


def _cache_put(key: str, decision: RouteDecision) -> None:
    _cache[key] = (time.monotonic() + cfg.ROUTER_CACHE_TTL_S, decision)
    _cache.move_to_end(key)
    while len(_cache) > cfg.ROUTER_CACHE_SIZE:
        _cache.popitem(last=False)


def _failure_class(exc: Exception) -> str:
    if isinstance(exc, RouterError):
        return exc.kind
    text = f"{type(exc).__name__} {exc}".lower()
    if isinstance(exc, TimeoutError) or "timeout" in text or "timed out" in text:
        return "timeout"
    if getattr(exc, "status_code", None) == 429 or any(
        w in text for w in ("ratelimit", "rate limit", "quota", "resource_exhausted", "429")
    ):
        return "quota"
    return "error"


def _parse(raw: str) -> RouteDecision:
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```")
    return RouteDecision.model_validate_json(raw)


async def _route(question: str, history, previous_was_clarify: bool):
    question = guard.normalize_question(question)
    key = _cache_key(question) if not history else None
    if key and (hit := _cache_get(key)) is not None:
        return hit, cfg.ROUTER_MODEL, True
    if not _acquire():
        raise RouterError("rate_limited")
    messages = build_messages(question, history, previous_was_clarify)
    for _ in range(2):
        try:
            raw, model = await _complete(messages)
        except Exception as e:
            raise RouterError(_failure_class(e)) from None
        try:
            decision = _parse(raw)
        except ValueError:
            continue
        if key:
            _cache_put(key, decision)
        return decision, model, False
    raise RouterError("invalid_json")


@dataclass
class Routed:
    decision: RouteDecision | None
    failure: str | None = None
    model: str = ""
    cached: bool = False
    latency_ms: int = 0


async def resolve(question: str, history, previous_was_clarify: bool = False) -> Routed:
    start = time.perf_counter()
    try:
        decision, model, cached = await _route(question, history, previous_was_clarify)
        failure = None
    except RouterError as e:
        decision, model, cached, failure = None, cfg.ROUTER_MODEL, False, e.kind
    except Exception:
        decision, model, cached, failure = None, cfg.ROUTER_MODEL, False, "error"
    return Routed(decision, failure, model, cached, int((time.perf_counter() - start) * 1000))


@dataclass(frozen=True)
class Action:
    intent: Intent
    answer: str | None = None
    in_scope: bool = True
    query: str | None = None
    store: bool = True
    note: str = ""


_CLARIFY_TEXT = {
    "topic": lambda: cfg.CLARIFY_ANSWER_TOPIC,
    "time": lambda: cfg.CLARIFY_ANSWER_TIME,
}


def _query(decision: RouteDecision, question: str) -> str:
    query = guard.normalize_question(" ".join((decision.standalone_query or "").split()))[: cfg.ROUTER_QUERY_MAX_CHARS].rstrip()
    return query or question


def apply_policy(decision: RouteDecision, question: str, previous_was_clarify: bool) -> Action:
    intent, conf = decision.intent, decision.confidence
    rag = Action(Intent.RAG, query=_query(decision, question))
    if intent == "injection":
        if conf >= cfg.ROUTER_BLOCK_CONFIDENCE:
            return Action(Intent.BLOCKED, cfg.GUARD_REFUSAL_ANSWER, in_scope=False, store=False)
        return replace(rag, note="injection_below_threshold")
    if intent == "off_topic":
        if conf >= cfg.ROUTER_OFFTOPIC_CONFIDENCE:
            return Action(Intent.OFF_TOPIC, cfg.OFF_TOPIC_ANSWER, in_scope=False, store=False)
        return rag
    if intent == "clarify":
        asks = decision.missing
        if asks and conf >= cfg.ROUTER_CLARIFY_CONFIDENCE and not previous_was_clarify:
            return Action(Intent.CLARIFY, _CLARIFY_TEXT[asks](), in_scope=True)
        return rag
    if intent != "rag" and conf >= cfg.ROUTER_MIN_CONFIDENCE:
        return Action(Intent(intent), small_talk.reply_for(Intent(intent)))
    return rag
