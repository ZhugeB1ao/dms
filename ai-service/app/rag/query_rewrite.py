"""Query rewriting via Groq Qwen to improve recall; best-effort fallback to None."""
import logging
import time
from concurrent.futures import ThreadPoolExecutor

import groq

from .. import config as cfg
from .. import texts
from ..llm import groq_client
from ..router import guard

log = logging.getLogger("uvicorn.error")

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="query-rewrite")
SYSTEM_PROMPT = texts.read_text("query_rewrite_prompt.txt")


def _kind(e: Exception) -> str:
    return type(e).__name__ + (f"<-{type(e.__cause__).__name__}" if e.__cause__ else "")


def _chat(messages: list[dict]) -> str:
    start = time.perf_counter()
    try:
        return groq_client.chat(messages, retries=0, timeout=cfg.QUERY_REWRITE_TIMEOUT_S)
    except groq_client.GroqError as e:
        if isinstance(e.__cause__, groq.APITimeoutError):
            raise
        remaining = cfg.QUERY_REWRITE_TIMEOUT_S - (time.perf_counter() - start)
        if remaining <= 1.2:
            raise
        time.sleep(1)
        return groq_client.chat(messages, retries=0, timeout=max(0.5, remaining - 1))


def rewrite(question: str) -> str | None:
    if not (cfg.GROQ_API_KEY and cfg.GROQ_QWEN_MODEL):
        return None
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": f"<question>\n{guard.neutralize(question)}\n</question>"},
    ]
    start = time.perf_counter()
    fut = _executor.submit(_chat, messages)
    try:
        raw = fut.result(timeout=cfg.QUERY_REWRITE_TIMEOUT_S)
    except Exception as e:
        fut.cancel()
        log.warning("query rewrite failed (%s) after %.1fs; using original query", _kind(e), time.perf_counter() - start)
        return None
    line = next((ln for ln in raw.splitlines() if ln.strip()), "")
    query = guard.normalize_question(line.strip().strip("\"'`"))[: cfg.QUERY_REWRITE_MAX_CHARS].rstrip()
    return query if query and query != question else None
