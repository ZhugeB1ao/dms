import io
import json
import math
import struct
import time
import wave
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import api, session
from app import config as cfg
from app.models import encoders
from app.rag import query_model as qm
from app.router import router_llm
from app.speech import stt, tts
from conftest import gateway_headers


def _make_wav_bytes(freq: float = 440.0, duration_s: float = 0.3, amplitude: int = 12000) -> bytes:
    sample_rate = 16000
    n_samples = int(sample_rate * duration_s)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_samples):
            val = int(amplitude * math.sin(2.0 * math.pi * freq * i / sample_rate))
            frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def _parse_sse(resp):
    out = []
    for block in resp.text.split("\n\n"):
        if block.startswith("data: "):
            raw = block[len("data: "):]
            out.append(raw if raw == "[DONE]" else json.loads(raw))
    return out


HIT = {
    "id": 101,
    "document_id": 10,
    "attachment_id": 42,
    "file_name": "circular.pdf",
    "summary": "Huong dan xu ly cong van den",
    "source": "Huong dan xu ly cong van den (circular.pdf)",
    "text": "Cong van den phai duoc tiep nhan trong 24 gio.",
    "payload": {
        "document_id": 10,
        "attachment_id": 42,
        "file_name": "circular.pdf",
        "summary": "Huong dan xu ly cong van den",
        "department_id": 1,
        "owner_id": 10,
        "assignee_ids": [],
        "status": "PUBLISHED",
        "direction": "INCOMING",
    },
    "retrieval_score": 0.88,
    "rerank_score": None,
}


@pytest.fixture(autouse=True)
def security_config(monkeypatch):
    monkeypatch.setattr(cfg, "GATEWAY_SHARED_SECRET", "test-gateway-secret")
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "test-internal-token")
    monkeypatch.setattr(cfg, "RERANK_ENABLED", False)
    monkeypatch.setattr(session, "_store", None)
    router_llm._calls.clear()
    router_llm._cache.clear()


@pytest.fixture
def client():
    return TestClient(api.app)


def test_health_endpoint(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"


def test_removed_endpoints_return_404(client):
    headers = gateway_headers(role="ADMIN", department_id=None)
    assert client.get("/conversations", headers=headers).status_code == 404
    assert client.get("/conversations/11111111-1111-4111-8111-111111111111", headers=headers).status_code == 404
    assert client.post("/call/greeting", headers=headers).status_code == 404
    assert client.post("/call/turn", headers=headers).status_code == 404
    assert client.post("/ask/voice/stream", headers=headers).status_code == 404


@pytest.mark.parametrize("method,path", [
    ("POST", "/ask"),
    ("POST", "/ask/stream"),
    ("POST", "/stt"),
    ("POST", "/tts"),
])
def test_gateway_protected_endpoints_reject_missing_or_invalid_identity_and_secret(client, method, path):
    # Missing identity headers -> 401
    assert client.request(method, path).status_code == 401

    # Invalid gateway secret -> 401
    bad_secret = gateway_headers(secret="wrong-secret")
    assert client.request(method, path, headers=bad_secret).status_code == 401

    # Invalid role -> 401
    bad_role = gateway_headers(role="STUDENT")
    assert client.request(method, path, headers=bad_role).status_code == 401

    # Missing department id for EMPLOYEE / MANAGER -> 401
    no_dept = gateway_headers(role="EMPLOYEE", department_id=None)
    assert client.request(method, path, headers=no_dept).status_code == 401
    mgr_no_dept = gateway_headers(role="MANAGER", department_id=None)
    assert client.request(method, path, headers=mgr_no_dept).status_code == 401


def test_ask_and_stream_cite_document_id_and_pass_caller_to_pipeline(client, monkeypatch):
    seen_callers = []
    captured_messages = []

    monkeypatch.setattr(
        qm,
        "find_hits",
        lambda question, caller, **kw: seen_callers.append(caller) or [HIT],
    )

    def fake_chat(messages, **kw):
        captured_messages.append(messages)
        return "Cong van den phai duoc tiep nhan trong 24 gio [circular.pdf, document_id: 10]."

    def fake_chat_stream(messages, **kw):
        captured_messages.append(messages)
        yield "Cong van den phai duoc tiep nhan trong 24 gio "
        yield "[circular.pdf, document_id: 10]."

    monkeypatch.setattr(qm.groq_client, "chat", fake_chat)
    monkeypatch.setattr(qm.groq_client, "chat_stream", fake_chat_stream)

    headers = gateway_headers(user_id=10, role="EMPLOYEE", department_id=1)

    resp = client.post("/ask", json={"question": "Thoi han tiep nhan cong van den?"}, headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["in_scope"] is True
    assert "document_id: 10" in body["answer"]
    assert body["sources"][0]["document_id"] == 10
    assert body["sources"][0]["attachment_id"] == 42
    assert body["sources"][0]["file_name"] == "circular.pdf"
    assert seen_callers[0].user_id == 10
    assert seen_callers[0].role == "EMPLOYEE"
    assert seen_callers[0].department_id == 1

    # Prompt sent to LLM includes document_id for citation
    assert "document_id: 10" in captured_messages[0][1]["content"]

    stream_resp = client.post("/ask/stream", json={"question": "Thoi han tiep nhan cong van den?"}, headers=headers)
    assert stream_resp.status_code == 200
    assert stream_resp.headers["content-type"].startswith("text/event-stream")
    events = _parse_sse(stream_resp)
    sources_evt, *deltas, done = events
    assert sources_evt["event"] == "sources"
    assert sources_evt["in_scope"] is True
    assert sources_evt["session_id"]
    src = sources_evt["sources"][0]
    assert src["document_id"] == 10
    assert src["attachment_id"] == 42
    assert src["file_name"] == "circular.pdf"
    assert src["summary"] == "Huong dan xu ly cong van den"
    assert src["score"] == pytest.approx(0.88)
    assert "document_id: 10" in "".join(d["text"] for d in deltas)
    assert done == "[DONE]"


def test_rerank_disabled_never_loads_or_calls_reranker(client, monkeypatch):
    monkeypatch.setattr(cfg, "RERANK_ENABLED", False)

    def forbidden_rerank(*args, **kwargs):
        raise AssertionError("CrossEncoder reranker must not be called when RERANK_ENABLED=false")

    monkeypatch.setattr(encoders, "rerank_scores", forbidden_rerank)
    monkeypatch.setattr(encoders, "get_reranker", forbidden_rerank)
    monkeypatch.setattr(
        encoders,
        "encode_texts",
        lambda texts, batch_size=None: np.ones((len(texts), cfg.EMBED_DIM), dtype=np.float32),
    )

    class FakeQdrant:
        def query_points(self, collection, **kwargs):
            return SimpleNamespace(
                points=[
                    SimpleNamespace(
                        id=101,
                        score=0.77,
                        payload={
                            "document_id": 10,
                            "attachment_id": 42,
                            "file_name": "circular.pdf",
                            "summary": "Summary",
                            "text": "Noi dung cong van",
                        },
                    )
                ]
            )

    monkeypatch.setattr(qm, "get_qdrant", lambda: FakeQdrant())
    monkeypatch.setattr(qm.query_rewrite, "rewrite", lambda q: None)
    monkeypatch.setattr(qm, "_still_readable", lambda hits, caller: hits)  # document-service's answer, tested in test_acl_filter
    monkeypatch.setattr(qm.groq_client, "chat", lambda msgs, **kw: "Tra loi [circular.pdf, document_id: 10].")
    monkeypatch.setattr(api.qdrant_setup, "ensure_alias", lambda c: None)
    monkeypatch.setattr(api.qdrant_setup, "validate_legs", lambda c: None)
    monkeypatch.setattr(api.embed_consumer, "start_consumer", lambda: None)

    monkeypatch.setitem(api._warmup, "status", "pending")
    with TestClient(api.app) as c:
        for _ in range(100):
            if c.get("/health").json()["models"] != "pending":
                break
            time.sleep(0.01)
        assert c.get("/health").json()["models"] == "ready"
        resp = c.post(
            "/ask",
            json={"question": "Cong van noi gi?"},
            headers=gateway_headers(),
        )
        assert resp.status_code == 200
        assert resp.json()["sources"][0]["score"] == pytest.approx(0.77)


def test_stt_endpoint_returns_text_and_engine_and_validates_audio(client, monkeypatch):
    headers = gateway_headers()

    # Invalid file signature -> 415
    bad_resp = client.post(
        "/stt",
        headers=headers,
        files={"file": ("malware.exe", b"MZ\x90\x00not-audio", "application/octet-stream")},
    )
    assert bad_resp.status_code == 415

    # ElevenLabs primary -> engine="elevenlabs"
    monkeypatch.setattr(cfg, "STT_PROVIDER", "elevenlabs")
    monkeypatch.setattr(cfg, "ELEVENLABS_API_KEY", "el-key")
    monkeypatch.setattr(stt, "_elevenlabs_stt_cooldown_until", 0.0)
    monkeypatch.setattr(stt, "_transcribe_elevenlabs", lambda b, fn: "Tra cuu cong van")
    voiced = _make_wav_bytes(amplitude=14000)

    resp = client.post(
        "/stt",
        headers=headers,
        files={"file": ("voice.wav", voiced, "audio/wav")},
    )
    assert resp.status_code == 200
    assert resp.json()["text"] == "Tra cuu cong van"
    assert resp.json()["engine"] == "elevenlabs"

    # Fallback to Groq Whisper -> engine="groq"
    monkeypatch.setattr(stt, "_transcribe_elevenlabs", lambda b, fn: (_ for _ in ()).throw(RuntimeError("el down")))
    monkeypatch.setattr(stt, "_transcribe_groq", lambda b, fn: "Thong bao noi bo")
    resp_fb = client.post(
        "/stt",
        headers=headers,
        files={"file": ("voice.wav", voiced, "audio/wav")},
    )
    assert resp_fb.status_code == 200
    assert resp_fb.json()["text"] == "Thong bao noi bo"
    assert resp_fb.json()["engine"] == "groq"


def test_tts_endpoint_returns_audio_mpeg_and_validates_text(client, monkeypatch):
    headers = gateway_headers()
    assert client.post("/tts", headers=headers, json={"text": "   "}).status_code == 400

    async def fake_stream(text: str, voice: str = "", already_normalized: bool = False):
        assert already_normalized is True
        yield b"ID3-MP3-AUDIO"

    monkeypatch.setattr(tts, "stream_speech_chunks", fake_stream)
    resp = client.post("/tts", headers=headers, json={"text": "Theo QĐ-ĐHHS, công văn đã ban hành."})
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "audio/mpeg"
    assert resp.content.startswith(b"ID3-MP3-AUDIO")


def test_embed_endpoints_enforce_internal_token_or_admin_and_fail_closed(client, monkeypatch):
    payload = {
        "document_id": 10,
        "attachment_id": 42,
        "file_name": "circular.pdf",
        "summary": "Summary",
        "text": "Noi dung",
        "department_id": 1,
        "owner_id": 10,
        "assignee_ids": [],
        "status": "DRAFT",
        "direction": "INCOMING",
    }

    # Employee is rejected (403)
    emp_headers = gateway_headers(role="EMPLOYEE", department_id=1)
    assert client.post("/embed", json=payload, headers=emp_headers).status_code == 403
    assert client.delete("/embed/10", headers=emp_headers).status_code == 403

    # No auth at all -> 401
    assert client.post("/embed", json=payload).status_code == 401
    assert client.delete("/embed/10").status_code == 401

    # Blank INTERNAL_TOKEN fails closed even if caller sends empty X-Internal-Token
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "")
    assert client.post("/embed", json=payload, headers={"X-Internal-Token": ""}).status_code == 401

    # Valid X-Internal-Token works
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "test-internal-token")
    monkeypatch.setattr("app.ingest.embed_service.embed_attachment", lambda **kw: {"paragraphs": 1, "upserted": 1})
    monkeypatch.setattr("app.ingest.embed_service.delete_document_vectors", lambda doc_id: 1)

    ok_tok = client.post("/embed", json=payload, headers={"X-Internal-Token": "test-internal-token"})
    assert ok_tok.status_code == 200
    assert ok_tok.json()["upserted"] == 1

    # Valid ADMIN caller also works (even without X-Department-Id)
    admin_headers = gateway_headers(user_id=1, role="ADMIN", department_id=None)
    ok_admin = client.delete("/embed/10", headers=admin_headers)
    assert ok_admin.status_code == 200


def test_ask_out_of_scope_skips_llm_and_isolates_same_session_uuid_across_users(client, monkeypatch):
    seen_histories = []

    monkeypatch.setattr(qm, "find_hits", lambda question, caller, **kw: [HIT] if "allowed" in question else [])
    monkeypatch.setattr(
        qm,
        "generate_answer",
        lambda question, hits, history=None: seen_histories.append((question, list(history or []))) or "OK [circular.pdf, document_id: 10].",
    )

    sid = "11111111-1111-4111-8111-111111111111"
    u1_headers = gateway_headers(user_id=10, role="EMPLOYEE", department_id=1)
    u2_headers = gateway_headers(user_id=20, role="EMPLOYEE", department_id=1)

    r1 = client.post("/ask", json={"question": "allowed secret u1", "session_id": sid}, headers=u1_headers)
    assert r1.status_code == 200 and r1.json()["in_scope"] is True

    r2 = client.post("/ask", json={"question": "allowed follow up u2", "session_id": sid}, headers=u2_headers)
    assert r2.status_code == 200
    assert seen_histories[1][1] == []  # User 2 must NOT see User 1's turn for the same session UUID

    r_oos = client.post("/ask", json={"question": "out of scope question", "session_id": sid}, headers=u1_headers)
    assert r_oos.status_code == 200
    assert r_oos.json()["in_scope"] is False
    assert r_oos.json()["sources"] == []
    assert len(seen_histories) == 2  # LLM not called when no hits


def test_stt_silence_and_tts_elevenlabs_fallback_to_google(client, monkeypatch):
    headers = gateway_headers()
    silent = _make_wav_bytes(amplitude=0)
    r_silent = client.post("/stt", headers=headers, files={"file": ("silence.wav", silent, "audio/wav")})
    assert r_silent.status_code == 200
    assert r_silent.json()["text"] == ""
    assert r_silent.json()["is_speech"] is False

    tts._TTS_CACHE.clear()
    monkeypatch.setattr(cfg, "TTS_PROVIDER", "elevenlabs")
    monkeypatch.setattr(cfg, "ELEVENLABS_API_KEY", "el-key")
    monkeypatch.setattr(tts, "_elevenlabs_tts_cooldown_until", 0.0)

    async def broken_el(segment: str, voice_id: str, lang: str = "vi"):
        raise RuntimeError("el error")
        yield b""

    async def fake_google(text: str, lang: str = "vi"):
        yield b"ID3-GOOGLE-FALLBACK"

    monkeypatch.setattr(tts, "_stream_elevenlabs_chunks", broken_el)
    monkeypatch.setattr(tts, "_fallback_google_tts_chunks", fake_google)

    r_tts = client.post("/tts", headers=headers, json={"text": "Xin chào."})
    assert r_tts.status_code == 200
    assert r_tts.headers["content-type"] == "audio/mpeg"
    assert r_tts.content == b"ID3-GOOGLE-FALLBACK"


def test_blank_gateway_secret_fails_closed(client, monkeypatch):
    monkeypatch.setattr(cfg, "GATEWAY_SHARED_SECRET", "")
    headers = gateway_headers(user_id=1, role="ADMIN", department_id=None, secret="")
    assert client.post("/ask", json={"question": "test"}, headers=headers).status_code == 401
    assert client.post("/ask/stream", json={"question": "test"}, headers=headers).status_code == 401
    assert client.post("/stt", headers=headers).status_code == 401
    assert client.post("/tts", json={"text": "hello"}, headers=headers).status_code == 401
    assert client.post("/embed", json={"document_id": 1, "attachment_id": 1, "text": "x"}, headers=headers).status_code == 401


def test_missing_qdrant_collection_returns_no_result_not_502(client, monkeypatch):
    empty_qdrant = qm.QdrantClient(":memory:")
    monkeypatch.setattr(qm, "get_qdrant", lambda: empty_qdrant)
    monkeypatch.setattr(qm.query_rewrite, "rewrite", lambda q: None)
    monkeypatch.setattr(
        encoders,
        "encode_texts",
        lambda texts, batch_size=None: np.ones((len(texts), cfg.EMBED_DIM), dtype=np.float32),
    )

    resp = client.post(
        "/ask",
        json={"question": "Quy định xử lý công văn đến là gì?"},
        headers=gateway_headers(user_id=10, role="EMPLOYEE", department_id=1),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["in_scope"] is False
    assert body["answer"] == cfg.NO_RESULT_ANSWER
    assert body["sources"] == []


def test_tts_elevenlabs_429_sets_cooldown_and_falls_back(client, monkeypatch):
    import httpx

    tts._TTS_CACHE.clear()
    monkeypatch.setattr(cfg, "TTS_PROVIDER", "elevenlabs")
    monkeypatch.setattr(cfg, "ELEVENLABS_API_KEY", "el-key")
    monkeypatch.setattr(tts, "_elevenlabs_tts_cooldown_until", 0.0)

    req = httpx.Request("POST", "https://api.elevenlabs.io/v1/text-to-speech/v/stream")
    resp_429 = httpx.Response(429, request=req)

    async def rate_limited_el(segment: str, voice_id: str, lang: str = "vi"):
        raise httpx.HTTPStatusError("rate limited", request=req, response=resp_429)
        yield b""

    async def fake_google(text: str, lang: str = "vi"):
        yield b"ID3-GOOGLE-429-FB"

    monkeypatch.setattr(tts, "_stream_elevenlabs_chunks", rate_limited_el)
    monkeypatch.setattr(tts, "_fallback_google_tts_chunks", fake_google)

    r_tts = client.post("/tts", headers=gateway_headers(), json={"text": "Xin chào."})
    assert r_tts.status_code == 200
    assert r_tts.content == b"ID3-GOOGLE-429-FB"
    assert tts._elevenlabs_tts_cooldown_until > time.monotonic()


def test_tts_lang_detection_and_normalization():
    assert tts._detect_tts_lang("Xin chào đại học") == "vi"
    assert tts._detect_tts_lang("The decision is published.") == "en"
    normalized = tts.normalize_text(
        "- Xem [tài liệu](https://example.com/a) tại https://hsu.edu.vn/van-ban/9 khi > 95%."
    )
    assert "https://" not in normalized
    assert "tài liệu" in normalized
    assert "lớn hơn 95 phần trăm" in normalized
    assert not normalized.startswith("-")


def test_tts_unavailable_returns_503_and_non_speakable_returns_204(client, monkeypatch):
    headers = gateway_headers()
    r_punct = client.post("/tts", headers=headers, json={"text": "*** ---"})
    assert r_punct.status_code == 204

    tts._TTS_CACHE.clear()
    monkeypatch.setattr(cfg, "TTS_PROVIDER", "google")
    monkeypatch.setattr(cfg, "ELEVENLABS_API_KEY", "")

    async def broken_google(text: str, lang: str = "vi"):
        raise RuntimeError("google down")
        yield b""

    monkeypatch.setattr(tts, "_fallback_google_tts_chunks", broken_google)
    r_503 = client.post("/tts", headers=headers, json={"text": "Xin chào."})
    assert r_503.status_code == 503


def test_ask_stream_skips_storing_empty_hits_and_handles_output_blocked(client, monkeypatch):
    headers = gateway_headers(user_id=10, role="EMPLOYEE", department_id=1)
    stored = []

    class FakeSession:
        def __init__(self):
            self.history = []
            self.previous_was_clarify = False

        async def add_turn(self, q, a, intent):
            stored.append((q, a, intent))

        def release(self):
            pass

    class FakeStore:
        async def open(self, key, reset=False):
            return FakeSession()

    async def fake_store():
        return FakeStore()

    monkeypatch.setattr(session, "store", fake_store)
    monkeypatch.setattr(qm, "find_hits", lambda question, caller, **kw: [])
    r_empty = client.post("/ask/stream", json={"question": "no match"}, headers=headers)
    assert r_empty.status_code == 200
    assert stored == []

    # OutputBlocked before any chunk -> clean delta refusal + [DONE]
    monkeypatch.setattr(qm, "find_hits", lambda question, caller, **kw: [HIT])

    def blocked_start(messages, **kw):
        raise api.guard.OutputBlocked()
        yield ""

    monkeypatch.setattr(qm.groq_client, "chat_stream", blocked_start)
    r_blk0 = client.post("/ask/stream", json={"question": "leak test"}, headers=headers)
    evts0 = _parse_sse(r_blk0)
    assert any(isinstance(e, dict) and e.get("event") == "delta" and e.get("text") == cfg.GUARD_REFUSAL_ANSWER for e in evts0)
    assert not any(isinstance(e, dict) and e.get("event") == "error" for e in evts0)
    assert evts0[-1] == "[DONE]"

    # OutputBlocked after partial chunk -> event: error
    def blocked_mid(messages, **kw):
        yield "partial text "
        raise api.guard.OutputBlocked()

    monkeypatch.setattr(qm.groq_client, "chat_stream", blocked_mid)
    r_blk1 = client.post("/ask/stream", json={"question": "leak mid"}, headers=headers)
    evts1 = _parse_sse(r_blk1)
    assert any(isinstance(e, dict) and e.get("event") == "error" and e.get("detail") == cfg.GUARD_REFUSAL_ANSWER for e in evts1)
