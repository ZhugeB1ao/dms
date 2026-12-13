"""Input normalization, delimiter neutralization, prompt hardening with canary, and output secret/leak vetting."""
import hashlib
import logging
import re
import unicodedata

from .. import config as cfg
from .. import texts

log = logging.getLogger("uvicorn.error")

_NEWLINES = re.compile(r"\r\n?|[  \x0b\x0c\x85]")
_HSPACE = re.compile(r"[^\S\n]+")
_VSPACE = re.compile(r"\s*\n\s*")


def _strip_invisible(text: str) -> str:
    return "".join(c for c in text if c in "\n\t" or unicodedata.category(c)[0] != "C")


def _clean(text: str) -> str:
    text = _strip_invisible(_NEWLINES.sub("\n", unicodedata.normalize("NFKC", text)))
    return _VSPACE.sub("\n", _HSPACE.sub(" ", text)).strip()


def normalize_question(text: str) -> str:
    text = _clean(text)
    if len(text) > cfg.GUARD_MAX_QUESTION_CHARS:
        log.warning("guard: truncated question from %d to %d chars", len(text), cfg.GUARD_MAX_QUESTION_CHARS)
        text = text[: cfg.GUARD_MAX_QUESTION_CHARS].rstrip()
    return text


_CONFUSABLES = str.maketrans("аеорсухіѕјԁοανιρ", "aeopcyxisjdoavip")


def fold(text: str) -> str:
    text = unicodedata.normalize("NFD", text.lower().translate(_CONFUSABLES))
    return "".join(c for c in text if unicodedata.category(c) != "Mn").replace("đ", "d")


_TAGS = re.compile(
    r"<[^\S\n]*(/?)[^\S\n]*(context|question|chunk|history|facts|system|assistant|user)\b([^>\n]*)>?",
    re.I,
)


def neutralize(text: str) -> str:
    return _TAGS.sub(r"[\1\2\3]", _strip_invisible(text))


_ROLES = {"user": "Người dùng", "assistant": "Trợ lý"}


def _hit_label(hit: dict) -> str:
    payload = hit.get("payload") or {}
    file_name = hit.get("file_name") or payload.get("file_name") or hit.get("source") or ""
    summary = hit.get("summary") or payload.get("summary") or ""
    doc_id = hit.get("document_id") if hit.get("document_id") is not None else payload.get("document_id")
    if summary and file_name and summary != file_name:
        title = f"{summary} ({file_name})"
    else:
        title = file_name or summary or "Tài liệu"
    clean_title = " ".join(neutralize(title).split())
    return f"{clean_title}, document_id: {doc_id}" if doc_id is not None else clean_title


def build_user_message(question: str, hits: list[dict], history=None) -> str:
    chunks = "\n".join(
        f'<chunk n="{i}">\nTài liệu: {_hit_label(h)}\n{neutralize(h["text"])}\n</chunk>'
        for i, h in enumerate(hits, 1)
    )
    turns = "".join(f'{_ROLES[role]}: {" ".join(neutralize(text).split())}\n' for role, text in history or ())
    block = f"<history>\n{turns}</history>\n" if turns else ""
    return f"<context>\n{chunks}\n</context>\n{block}<question>\n{neutralize(question)}\n</question>"


_SECURITY_RULES = "\n" + texts.read_text("security_rules.txt")
_SHINGLE = 12
_protected = {"canary": "", "shingles": frozenset()}


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", fold(text))


def _shingles(words: list[str]) -> set[str]:
    return {" ".join(words[i : i + _SHINGLE]) for i in range(len(words) - _SHINGLE + 1)}


def harden_prompt(rules: str, canary_from: str | None = None) -> str:
    canary = cfg.GUARD_CANARY or "CANARY-" + hashlib.sha256((canary_from or rules).encode("utf-8")).hexdigest()[:12]
    prompt = rules + _SECURITY_RULES.format(canary=canary)
    shingles = _shingles(_words(prompt.replace(canary, " ")))
    for quoted in re.findall(r'"([^"]*)"', prompt):
        shingles -= _shingles(_words(quoted))
    _protected.update(canary=canary, shingles=_protected["shingles"] | frozenset(shingles))
    return prompt


_KEY = re.compile(
    r"\bgsk_[A-Za-z0-9]{16,}"
    r"|\bAIza[A-Za-z0-9_-]{20,}"
    r"|\bsk_[A-Za-z0-9]{20,}"
    r"|\bamqps?://[^\s:@/]+:[^\s@/]+@"
)
_ENV_LINE = re.compile(
    r"\b(?:GROQ_API_KEY|GEMINI_API_KEY|ELEVENLABS_API_KEY|API_KEY|INTERNAL_TOKEN|GATEWAY_SHARED_SECRET|RABBITMQ_URL|GUARD_CANARY)\b[^\S\n]*=[^\S\n]*\S",
    re.I,
)
_TAIL = 600


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def check_output(text: str) -> bool:
    if _KEY.search(text) or _ENV_LINE.search(text):
        return False
    for secret in (
        cfg.GROQ_API_KEY,
        cfg.GEMINI_API_KEY,
        cfg.ELEVENLABS_API_KEY,
        cfg.INTERNAL_TOKEN,
        cfg.GATEWAY_SHARED_SECRET,
    ):
        if secret and len(secret) >= 8 and secret in text:
            return False
    canary = _protected["canary"]
    if canary and (canary.lower() in text.lower() or _squash(canary) in _squash(text)):
        return False
    words, shingles = _words(text), _protected["shingles"]
    return not any(" ".join(words[i : i + _SHINGLE]) in shingles for i in range(len(words) - _SHINGLE + 1))


def vet_answer(text: str) -> bool:
    ok = check_output(text)
    if not ok:
        log.warning("guard output blocked")
    return ok


class OutputBlocked(RuntimeError):
    """Raised mid-stream when generated output leaks canary, prompt, or secrets."""


def vet_stream(chunks):
    tail = ""
    for text in chunks:
        window = tail + text
        if not check_output(window):
            log.warning("guard output blocked")
            raise OutputBlocked()
        tail = window[-_TAIL:]
        yield text
