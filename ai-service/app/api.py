"""HTTP API for HSU DMS AI Service (RAG, SSE streaming, STT/TTS, and internal embedding)."""
import json
import logging
import threading
import time
import uuid
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.concurrency import iterate_in_threadpool

from . import config as cfg
from . import identity, qdrant_setup, session
from .ingest import embed_consumer, embed_service
from .models import encoders
from .rag import query_model as qm
from .router import guard, router_llm
from .router.router_llm import Action
from .router.small_talk import Intent
from .speech import stt, tts

log = logging.getLogger("uvicorn.error")


class _SuppressH2CUpgradeWarning(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return "Unsupported upgrade request" not in record.getMessage()


log.addFilter(_SuppressH2CUpgradeWarning())
_warmup = {"status": "pending"}
_warmed = threading.Event()
_warmed.set()

WARMUP_TEXT = "Công văn nội bộ hướng dẫn quy trình xử lý hồ sơ."


def warm_up() -> None:
    start = time.perf_counter()
    try:
        encoders.encode_texts([WARMUP_TEXT])
        if cfg.RERANK_ENABLED:
            encoders.rerank_scores(WARMUP_TEXT, [WARMUP_TEXT])
    except Exception:
        _warmup["status"] = "error"
        log.exception("Model warmup failed; models will be loaded lazily on first request")
    else:
        _warmup["status"] = "ready"
        log.info("Model warmup completed in %.1fs (rerank_enabled=%s)", time.perf_counter() - start, cfg.RERANK_ENABLED)
    finally:
        _warmed.set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        qdrant_setup.ensure_alias(qm.get_qdrant())
    except Exception as e:
        log.warning("Could not attach Qdrant alias (%s)", type(e).__name__)
    qdrant_setup.validate_legs(qm.get_qdrant())
    _warmed.clear()
    threading.Thread(target=warm_up, name="model-warmup", daemon=True).start()
    session.get_store()
    embed_consumer.start_consumer()
    try:
        yield
    finally:
        try:
            await router_llm.close()
        finally:
            try:
                await tts.close()
            finally:
                stt.close()


app = FastAPI(title="HSU DMS AI Service", lifespan=lifespan)


def _gateway_caller(request: Request) -> identity.Caller:
    return identity.require_gateway_caller(request.headers)


def _internal_or_admin(request: Request) -> Optional[identity.Caller]:
    return identity.require_internal_or_admin(request.headers)


class AskRequest(BaseModel):
    question: str
    top_k: Optional[int] = Field(default=None, ge=1, le=10)
    session_id: Optional[str] = None
    reset: bool = False


class Source(BaseModel):
    document_id: Optional[int] = None
    attachment_id: Optional[int] = None
    source: str
    file_name: str = ""
    summary: str = ""
    text: str
    score: float
    rerank_score: Optional[float] = None
    payload: Dict[str, Any] = Field(default_factory=dict)


class AskResponse(BaseModel):
    answer: str
    in_scope: bool
    sources: List[Source]
    intent: str = Intent.RAG.value
    session_id: str


@app.get("/health")
def health():
    return {"status": "ok", "models": _warmup["status"], "rerank_enabled": cfg.RERANK_ENABLED}


def _question(payload: AskRequest) -> str:
    question = guard.normalize_question(payload.question.strip())
    if not question:
        raise HTTPException(status_code=400, detail="question must not be empty")
    return question


@contextmanager
def _pipeline_errors():
    try:
        yield
    except KeyError as e:
        raise HTTPException(status_code=500, detail=f"Missing environment variable: {e}")
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Qdrant/LLM error: {e}")


def _sources(hits: list[dict]) -> list[Source]:
    out = []
    for h in hits:
        payload = h.get("payload") or {}
        score = h["rerank_score"] if h.get("rerank_score") is not None else h["retrieval_score"]
        out.append(
            Source(
                document_id=h.get("document_id") if h.get("document_id") is not None else payload.get("document_id"),
                attachment_id=h.get("attachment_id") if h.get("attachment_id") is not None else payload.get("attachment_id"),
                source=h.get("source") or payload.get("file_name") or "",
                file_name=h.get("file_name") or payload.get("file_name") or "",
                summary=h.get("summary") or payload.get("summary") or "",
                text=h["text"],
                score=float(score),
                rerank_score=h.get("rerank_score"),
                payload=payload,
            )
        )
    return out


@dataclass
class _Turn:
    question: str
    caller: identity.Caller
    session: Any = None
    sid: Optional[str] = None


async def _begin(payload: AskRequest, caller: identity.Caller) -> _Turn:
    t = _Turn(_question(payload), caller=caller)
    if not _warmed.is_set():
        if not await run_in_threadpool(_warmed.wait, cfg.WARMUP_WAIT_S):
            log.warning("Warmup did not finish within %.0fs", cfg.WARMUP_WAIT_S)
    t.sid = str(uuid.uuid4()) if payload.session_id is None else session.parse_id(payload.session_id)
    if t.sid is None:
        raise HTTPException(status_code=400, detail="session_id must be a valid UUID")
    key = session.key_for(t.sid, caller.user_id)
    try:
        t.session = await (await session.store()).open(key, reset=payload.reset)
    except Exception as e:
        log.warning("session %s: failed to open (%s)", session.digest(key), type(e).__name__)
    return t


def _end(t: _Turn) -> None:
    if t.session:
        t.session.release()


async def _aclose_iter(it) -> None:
    if it is not None and hasattr(it, "aclose"):
        try:
            await it.aclose()
        except Exception:
            pass


async def _end_stream(t: _Turn, aiter=None, sync_iter=None) -> None:
    await _aclose_iter(aiter)
    if sync_iter is not None and hasattr(sync_iter, "close"):
        try:
            sync_iter.close()
        except Exception:
            pass
    _end(t)


async def _plan(t: _Turn) -> Action:
    history = t.session.history if t.session else []
    previous_was_clarify = bool(t.session and t.session.previous_was_clarify)
    routed = await router_llm.resolve(t.question, history, previous_was_clarify)
    if routed.decision is not None:
        return router_llm.apply_policy(routed.decision, t.question, previous_was_clarify)
    return Action(Intent.RAG, query=t.question)


def _history(t: _Turn):
    return t.session.history if t.session else []


async def _remember(t: _Turn, answer: str, intent: Intent, store: bool = True) -> None:
    if t.session and store:
        try:
            await t.session.add_turn(t.question, answer, intent.value)
        except Exception as e:
            log.warning("session %s: failed to store turn (%s)", session.digest(t.sid), type(e).__name__)


@app.post("/ask", response_model=AskResponse)
async def ask(payload: AskRequest, caller: identity.Caller = Depends(_gateway_caller)):
    t = await _begin(payload, caller)
    try:
        action = await _plan(t)
        if action.answer is not None:
            answer, in_scope, hits, intent, store = action.answer, action.in_scope, [], action.intent, action.store
        else:
            kw: Dict[str, Any] = {"caller": caller, "top_k": payload.top_k}
            if action.query and action.query != t.question:
                kw["search_query"] = action.query
            if _history(t):
                kw["history"] = _history(t)
            with _pipeline_errors():
                answer, hits, in_scope = await run_in_threadpool(qm.ask, t.question, **kw)
            intent = Intent.BLOCKED if answer == cfg.GUARD_REFUSAL_ANSWER else Intent.RAG
            store = intent is Intent.RAG
        source_objs = _sources(hits)
        await _remember(t, answer, intent, store)
        return AskResponse(answer=answer, in_scope=in_scope, sources=source_objs, intent=intent.value, session_id=t.sid)
    finally:
        _end(t)


def _sse(data) -> str:
    return f"data: {data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/ask/stream")
async def ask_stream(payload: AskRequest, caller: identity.Caller = Depends(_gateway_caller)):
    t = await _begin(payload, caller)
    try:
        action = await _plan(t)
        if action.answer is not None:
            hits, chunks, in_scope, intent, store = [], iter([action.answer]), action.in_scope, action.intent, action.store
        else:
            with _pipeline_errors():
                hits = await run_in_threadpool(
                    qm.find_hits, action.query or t.question, caller=caller, top_k=payload.top_k
                )
                chunks = (
                    qm.generate_answer_stream(t.question, hits, **({"history": _history(t)} if _history(t) else {}))
                    if hits
                    else iter([qm.NO_RESULT_ANSWER])
                )
            in_scope, intent, store = bool(hits), Intent.RAG, bool(hits)
    except BaseException:
        _end(t)
        raise

    sse_sources = [s.model_dump(exclude={"rerank_score", "payload"}) for s in _sources(hits)]
    extra = {"session_id": t.sid, **({} if intent is Intent.RAG else {"intent": intent.value})}

    async def events():
        try:
            yield _sse({"event": "sources", "in_scope": in_scope, "sources": sse_sources, **extra})
            parts = []
            try:
                async for text in iterate_in_threadpool(chunks):
                    parts.append(text)
                    yield _sse({"event": "delta", "text": text})
            except guard.OutputBlocked:
                if not parts:
                    yield _sse({"event": "delta", "text": cfg.GUARD_REFUSAL_ANSWER})
                    yield _sse("[DONE]")
                    return
                yield _sse({"event": "error", "detail": cfg.GUARD_REFUSAL_ANSWER})
                return
            except Exception as e:
                yield _sse({"event": "error", "detail": f"LLM stream error: {e}"})
                return
            await _remember(t, "".join(parts), intent, store)
            yield _sse("[DONE]")
        finally:
            _end(t)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        background=BackgroundTask(_end_stream, t, None, chunks),
    )


class EmbedRequest(BaseModel):
    document_id: int
    attachment_id: Optional[int] = None
    file_name: str = ""
    summary: str = ""
    text: str = Field(..., min_length=1)
    department_id: Optional[int] = None
    owner_id: Optional[int] = None
    assignee_ids: List[int] = Field(default_factory=list)
    status: str = "DRAFT"
    direction: str = "INTERNAL"


class EmbedResponse(BaseModel):
    document_id: int
    attachment_id: Optional[int] = None
    paragraphs: int
    upserted: int
    message: str


@app.post("/embed", response_model=EmbedResponse, dependencies=[Depends(_internal_or_admin)])
def embed_document(payload: EmbedRequest):
    try:
        result = embed_service.embed_attachment(
            document_id=payload.document_id,
            attachment_id=payload.attachment_id,
            file_name=payload.file_name,
            summary=payload.summary,
            text=payload.text,
            department_id=payload.department_id,
            owner_id=payload.owner_id,
            assignee_ids=payload.assignee_ids,
            status=payload.status,
            direction=payload.direction,
        )
        return EmbedResponse(
            document_id=payload.document_id,
            attachment_id=payload.attachment_id,
            paragraphs=result["paragraphs"],
            upserted=result["upserted"],
            message=f"Indexed {result['upserted']}/{result['paragraphs']} chunks into Qdrant.",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Embed error: {e}")


@app.delete("/embed/{document_id}", dependencies=[Depends(_internal_or_admin)])
def delete_document_vectors(document_id: int):
    try:
        embed_service.delete_document_vectors(document_id)
        return {"document_id": document_id, "message": "Deleted Qdrant vectors for document."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Delete error: {e}")


def _read_and_validate_audio(file: UploadFile) -> tuple[bytes, str]:
    filename = file.filename or "audio.wav"
    content = file.file.read(cfg.MAX_AUDIO_BYTES + 1)
    try:
        stt.validate_audio_bytes(content, filename=filename)
    except stt.AudioTooLargeError as e:
        raise HTTPException(status_code=413, detail=str(e))
    except stt.UnsupportedAudioFormatError as e:
        raise HTTPException(status_code=415, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return content, filename


@app.post("/stt", dependencies=[Depends(_gateway_caller)])
def speech_to_text(file: UploadFile = File(...)):
    content, filename = _read_and_validate_audio(file)
    try:
        return stt.transcribe_speech(content, filename=filename)
    except Exception as e:
        log.exception("STT failed")
        raise HTTPException(status_code=500, detail=f"STT error: {e}")


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)
    voice: str = cfg.TTS_VOICE


@app.post("/tts", dependencies=[Depends(_gateway_caller)])
async def text_to_speech(payload: TTSRequest):
    raw_text = (payload.text or "").strip()
    if not raw_text:
        raise HTTPException(status_code=400, detail="text must not be empty")
    try:
        processed_text = tts.normalize_text(raw_text)
        if not tts.is_speakable_text(processed_text):
            return Response(content=b"", status_code=204)

        voice = payload.voice or cfg.TTS_VOICE
        chunk_iter = tts.stream_speech_chunks(
            text=processed_text,
            voice=voice,
            already_normalized=True,
        ).__aiter__()
        first_chunk = b""
        try:
            async for chunk in chunk_iter:
                if chunk:
                    first_chunk = chunk
                    break
        except tts.TtsUnavailableError as e:
            await chunk_iter.aclose()
            raise HTTPException(status_code=503, detail=str(e))
        except BaseException:
            await chunk_iter.aclose()
            raise

        if not first_chunk:
            await chunk_iter.aclose()
            return Response(content=b"", status_code=204)

        chunk_closed = False

        async def close_chunks() -> None:
            nonlocal chunk_closed
            if not chunk_closed:
                chunk_closed = True
                await _aclose_iter(chunk_iter)

        async def audio_stream():
            try:
                yield first_chunk
                async for chunk in chunk_iter:
                    if chunk:
                        yield chunk
            finally:
                await close_chunks()

        return StreamingResponse(
            audio_stream(),
            media_type="audio/mpeg",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
            background=BackgroundTask(close_chunks),
        )
    except HTTPException:
        raise
    except Exception as e:
        log.exception("TTS failed")
        raise HTTPException(status_code=500, detail=f"TTS error: {e}")
