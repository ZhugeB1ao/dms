"""Text-to-Speech: text normalization, ElevenLabs streaming TTS + Google Translate TTS fallback."""
import asyncio
import logging
import re
import time
from collections import OrderedDict
from typing import AsyncIterator, List, Optional, Tuple

import httpx

from .. import config as cfg, texts

log = logging.getLogger("uvicorn.error")

_ELEVENLABS_TTS_COOLDOWN_S = 60.0
_elevenlabs_tts_cooldown_until: float = 0.0

_http_client: Optional[httpx.AsyncClient] = None
_http_client_loop: Optional[asyncio.AbstractEventLoop] = None

_TTS_CACHE: "OrderedDict[Tuple[str, str, str], bytes]" = OrderedDict()
_TTS_CACHE_MAX = 128

TTS_RULES: List[Tuple[re.Pattern, str]] = texts.read_rules("tts_rules.jsonl", "replace")


def _get_http_client() -> httpx.AsyncClient:
    global _http_client, _http_client_loop
    loop = asyncio.get_running_loop()
    if _http_client is None or _http_client.is_closed or _http_client_loop is not loop:
        _http_client = httpx.AsyncClient(
            timeout=httpx.Timeout(12.0, connect=4.0),
            headers={"User-Agent": "Mozilla/5.0"},
            limits=httpx.Limits(max_keepalive_connections=8, max_connections=16),
        )
        _http_client_loop = loop
    return _http_client


async def close() -> None:
    global _http_client, _http_client_loop
    client, _http_client = _http_client, None
    _http_client_loop = None
    if client is not None and not client.is_closed:
        await client.aclose()


def normalize_text(text: str) -> str:
    if not text:
        return ""
    cleaned = text
    for pattern, replacement in TTS_RULES:
        cleaned = pattern.sub(replacement, cleaned)
    cleaned = re.sub(r"[#*`_~]+", "", cleaned)
    cleaned = re.sub(r"\|+", " ", cleaned)
    cleaned = re.sub(r"\s+([.,;:!?])", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


_VI_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]",
    re.IGNORECASE,
)


class TtsUnavailableError(RuntimeError):
    """Raised when all configured TTS providers fail for speakable text."""


def _detect_tts_lang(text: str) -> str:
    return "vi" if _VI_DIACRITIC_RE.search(text or "") else "en"


def is_speakable_text(text: str) -> bool:
    return bool(text and re.search(r"[a-zA-Z0-9à-ỹÀ-Ỹ]", text))


def _split_tts_sentences(text: str, max_chars: int = 180) -> List[str]:
    parts: List[str] = []
    for raw_sentence in re.split(r"(?<=[.!?;:])\s+|\n+", text):
        sentence = raw_sentence.strip()
        if not sentence:
            continue
        while len(sentence) > max_chars:
            split_idx = sentence.rfind(" ", 0, max_chars)
            if split_idx <= 0:
                split_idx = max_chars
            parts.append(sentence[:split_idx].strip())
            sentence = sentence[split_idx:].strip()
        if sentence:
            parts.append(sentence)
    return parts


def _split_stream_segments(text: str, first_max_chars: int = 120, next_max_chars: int = 280) -> List[str]:
    raw_sentences = [s for s in _split_tts_sentences(text, max_chars=next_max_chars) if is_speakable_text(s)]
    if not raw_sentences:
        return []

    segments: List[str] = []
    first = raw_sentences[0]
    if len(first) > first_max_chars:
        comma_idx = first.rfind(",", 0, first_max_chars)
        split_idx = comma_idx + 1 if comma_idx > 35 else first.rfind(" ", 0, first_max_chars)
        if split_idx <= 0:
            split_idx = first_max_chars
        segments.append(first[:split_idx].strip())
        remainder = first[split_idx:].strip()
        rest_sentences = ([remainder] if is_speakable_text(remainder) else []) + raw_sentences[1:]
    else:
        segments.append(first)
        rest_sentences = raw_sentences[1:]

    buf = ""
    for sent in rest_sentences:
        if not buf:
            buf = sent
        elif len(buf) + 1 + len(sent) <= next_max_chars:
            buf = f"{buf} {sent}"
        else:
            segments.append(buf)
            buf = sent
    if buf:
        segments.append(buf)
    return segments


def _cache_get(key: Tuple[str, str, str]) -> Optional[bytes]:
    if key in _TTS_CACHE:
        _TTS_CACHE.move_to_end(key)
        return _TTS_CACHE[key]
    return None


def _cache_put(key: Tuple[str, str, str], data: bytes) -> None:
    if not data:
        return
    _TTS_CACHE[key] = data
    _TTS_CACHE.move_to_end(key)
    while len(_TTS_CACHE) > _TTS_CACHE_MAX:
        _TTS_CACHE.popitem(last=False)


def _resolve_elevenlabs_voice_id(voice: str) -> str:
    if not voice or voice == cfg.TTS_VOICE:
        return cfg.ELEVENLABS_VOICE_ID
    return voice


async def _stream_elevenlabs_chunks(segment: str, voice_id: str, lang: str = "vi") -> AsyncIterator[bytes]:
    client = _get_http_client()
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/stream"
    async with client.stream(
        "POST",
        url,
        params={"output_format": "mp3_44100_128"},
        headers={
            "xi-api-key": cfg.ELEVENLABS_API_KEY,
            "Accept": "audio/mpeg",
            "Content-Type": "application/json",
        },
        json={
            "text": segment,
            "model_id": cfg.ELEVENLABS_TTS_MODEL,
            "language_code": lang,
        },
    ) as resp:
        resp.raise_for_status()
        async for chunk in resp.aiter_bytes():
            if chunk:
                yield chunk


async def _fallback_google_tts_chunks(text: str, lang: str = "vi") -> AsyncIterator[bytes]:
    segments = [s for s in _split_tts_sentences(text, max_chars=180) if is_speakable_text(s)]
    if not segments:
        return
    client = _get_http_client()
    sem = asyncio.Semaphore(4)

    async def fetch_seg(seg: str) -> bytes:
        async with sem:
            resp = await client.get(
                "https://translate.googleapis.com/translate_tts",
                params={"ie": "UTF-8", "tl": lang, "client": "tw-ob", "q": seg},
            )
            if resp.status_code != 200 or not resp.content:
                raise RuntimeError(f"Google TTS HTTP {resp.status_code}")
            return resp.content

    tasks = [asyncio.create_task(fetch_seg(s)) for s in segments]
    try:
        for task in tasks:
            data = await task
            if data:
                yield data
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def _stream_single_segment(segment: str, voice: str) -> AsyncIterator[bytes]:
    global _elevenlabs_tts_cooldown_until
    provider = cfg.TTS_PROVIDER
    cache_key = (provider, segment, voice)
    cached = _cache_get(cache_key)
    if cached is not None:
        yield cached
        return

    collected = bytearray()
    now = time.monotonic()
    lang = _detect_tts_lang(segment)

    if provider == "elevenlabs" and cfg.ELEVENLABS_API_KEY and now >= _elevenlabs_tts_cooldown_until:
        audio_received = False
        try:
            voice_id = _resolve_elevenlabs_voice_id(voice)
            async for chunk in _stream_elevenlabs_chunks(segment, voice_id, lang=lang):
                audio_received = True
                collected.extend(chunk)
                yield chunk
            if audio_received:
                _cache_put(cache_key, bytes(collected))
                return
        except httpx.HTTPStatusError as e:
            if audio_received:
                return
            if e.response.status_code in (401, 402, 429):
                _elevenlabs_tts_cooldown_until = time.monotonic() + _ELEVENLABS_TTS_COOLDOWN_S
            log.warning("ElevenLabs TTS HTTP %d, falling back to Google TTS.", e.response.status_code)
        except Exception as e:
            if audio_received:
                return
            log.warning("ElevenLabs TTS failed (%s), falling back to Google TTS.", type(e).__name__)

    google_key = ("google", segment, voice)
    cached_google = _cache_get(google_key)
    if cached_google is not None:
        yield cached_google
        return
    try:
        async for chunk in _fallback_google_tts_chunks(segment, lang=lang):
            collected.extend(chunk)
            yield chunk
    except Exception as e:
        log.warning("Google TTS failed (%s)", type(e).__name__)
        raise TtsUnavailableError("TTS service is temporarily unavailable.") from e
    if collected:
        _cache_put(google_key, bytes(collected))
    else:
        raise TtsUnavailableError("TTS service is temporarily unavailable.")


async def _prefetch_segment_bytes(segment: str, voice: str) -> bytes:
    buf = bytearray()
    async for chunk in _stream_single_segment(segment, voice=voice):
        buf.extend(chunk)
    return bytes(buf)


async def stream_speech_chunks(
    text: str,
    voice: str = cfg.TTS_VOICE,
    already_normalized: bool = False,
) -> AsyncIterator[bytes]:
    cleaned_text = text if already_normalized else normalize_text(text)
    if not is_speakable_text(cleaned_text):
        return
    segments = _split_stream_segments(cleaned_text)
    if not segments:
        return

    next_task: Optional[asyncio.Task[bytes]] = None
    try:
        async for chunk in _stream_single_segment(segments[0], voice=voice):
            if next_task is None and len(segments) > 1:
                next_task = asyncio.create_task(_prefetch_segment_bytes(segments[1], voice=voice))
            yield chunk

        if next_task is None and len(segments) > 1:
            next_task = asyncio.create_task(_prefetch_segment_bytes(segments[1], voice=voice))

        for idx in range(1, len(segments)):
            current_task = next_task
            if idx + 1 < len(segments):
                next_task = asyncio.create_task(_prefetch_segment_bytes(segments[idx + 1], voice=voice))
            else:
                next_task = None
            if current_task is not None:
                seg_bytes = await current_task
                if seg_bytes:
                    yield seg_bytes
    finally:
        if next_task is not None:
            if not next_task.done():
                next_task.cancel()
            await asyncio.gather(next_task, return_exceptions=True)
