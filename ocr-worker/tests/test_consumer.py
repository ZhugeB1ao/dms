import json

import httpx
import pytest

from app import config as cfg
from app import consumer, extract, paddle_vl


def test_process_happy_path_parses_rfc5987_filename_and_sends_internal_token(monkeypatch):
    calls = []
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "secret-token-123")
    monkeypatch.setattr(cfg, "DOCUMENT_SERVICE_URL", "http://document-service:8085")

    def fake_put(url, headers=None, json=None, timeout=None):
        calls.append(("PUT", url, dict(headers or {}), dict(json or {})))
        return httpx.Response(200, request=httpx.Request("PUT", url))

    def fake_get(url, headers=None, timeout=None):
        calls.append(("GET", url, dict(headers or {}), None))
        return httpx.Response(
            200,
            content=b"%PDF-1.4\nfake",
            headers={
                "Content-Type": "application/pdf",
                "Content-Disposition": "attachment; filename=\"fallback.pdf\"; filename*=UTF-8''C%C3%B4ng%20v%C4%83n.pdf",
            },
            request=httpx.Request("GET", url),
        )

    extracted_args = {}

    def fake_extract(data, filename, content_type=""):
        extracted_args["data"] = data
        extracted_args["filename"] = filename
        extracted_args["content_type"] = content_type
        return extract.Result(text="Noi dung cong van", pages=1, ocr_pages=1)

    monkeypatch.setattr(consumer.httpx, "put", fake_put)
    monkeypatch.setattr(consumer.httpx, "get", fake_get)
    monkeypatch.setattr(consumer.extract, "extract", fake_extract)

    consumer.process(42, queued_at="2026-12-13T10:00:00Z")

    assert extracted_args["filename"] == "Công văn.pdf"
    assert extracted_args["content_type"] == "application/pdf"
    assert [c[0] for c in calls] == ["PUT", "GET", "PUT"]
    assert all(c[2].get("X-Internal-Token") == "secret-token-123" for c in calls)
    assert calls[0][1].endswith("/internal/attachments/42/ocr")
    assert calls[0][3] == {"status": "PROCESSING", "queuedAt": "2026-12-13T10:00:00Z"}
    assert calls[1][1].endswith("/internal/attachments/42/content")
    assert calls[2][3] == {
        "status": "DONE",
        "ocrText": "Noi dung cong van",
        "queuedAt": "2026-12-13T10:00:00Z",
    }


def test_process_permanent_error_reports_failed_and_acks(monkeypatch):
    put_payloads = []
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "tok")

    def fake_put(url, headers=None, json=None, timeout=None):
        put_payloads.append(json)
        return httpx.Response(200, request=httpx.Request("PUT", url))

    def fake_get(url, headers=None, timeout=None):
        return httpx.Response(
            200,
            content=b"corrupt",
            headers={"Content-Type": "application/pdf"},
            request=httpx.Request("GET", url),
        )

    def fake_extract(data, filename, content_type=""):
        raise extract.UnreadableFile("Corrupted PDF stream")

    monkeypatch.setattr(consumer.httpx, "put", fake_put)
    monkeypatch.setattr(consumer.httpx, "get", fake_get)
    monkeypatch.setattr(consumer.extract, "extract", fake_extract)

    consumer.process(7, queued_at="2026-12-13T10:00:00Z")

    assert len(put_payloads) == 2
    assert put_payloads[0]["status"] == "PROCESSING"
    assert put_payloads[1]["status"] == "FAILED"
    assert "Corrupted PDF stream" in put_payloads[1]["ocrError"]


@pytest.mark.parametrize("status_code", [404, 409])
def test_process_skips_download_on_404_or_409(monkeypatch, status_code):
    def fake_put(url, headers=None, json=None, timeout=None):
        return httpx.Response(status_code, request=httpx.Request("PUT", url))

    def fail_get(*args, **kwargs):
        raise AssertionError("GET should not be called when PROCESSING returns 404/409")

    monkeypatch.setattr(consumer.httpx, "put", fake_put)
    monkeypatch.setattr(consumer.httpx, "get", fail_get)

    consumer.process(99, queued_at="2026-12-13T10:00:00Z")


def test_process_transient_error_raises_for_retry(monkeypatch):
    def fake_put(url, headers=None, json=None, timeout=None):
        return httpx.Response(503, request=httpx.Request("PUT", url))

    monkeypatch.setattr(consumer.httpx, "put", fake_put)

    with pytest.raises(RuntimeError):
        consumer.process(11, queued_at="2026-12-13T10:00:00Z")


def test_work_rejects_with_requeue_on_transient_failure_and_acks_invalid_json(monkeypatch):
    scheduled = []

    class FakeConnection:
        def add_callback_threadsafe(self, fn):
            scheduled.append(fn)

    class FakeChannel:
        def __init__(self):
            self.actions = []

        def basic_ack(self, tag):
            self.actions.append(("ack", tag))

        def basic_reject(self, tag, requeue=True):
            self.actions.append(("reject", tag, requeue))

    conn = FakeConnection()
    ch = FakeChannel()

    # Invalid JSON -> ACK immediately
    consumer._work(conn, ch, 1, b"not-json")
    scheduled.pop()()
    assert ch.actions[-1] == ("ack", 1)

    # Transient failure -> sleep backoff & NACK requeue=True
    monkeypatch.setattr(cfg, "OCR_JOB_BACKOFF_S", 0)
    monkeypatch.setattr(consumer, "process", lambda *_a, **_kw: (_ for _ in ()).throw(paddle_vl.OcrUnavailable("down")))
    consumer._work(conn, ch, 2, json.dumps({"attachmentId": 42, "queuedAt": "2026-12-13T10:00:00Z"}).encode())
    scheduled.pop()()
    assert ch.actions[-1] == ("reject", 2, True)


def test_work_handles_closed_connection_callback_without_crashing(monkeypatch):
    class ClosedConn:
        def add_callback_threadsafe(self, _fn):
            raise RuntimeError("Stream connection closed")

    monkeypatch.setattr(cfg, "OCR_JOB_BACKOFF_S", 0)
    monkeypatch.setattr(consumer, "process", lambda *_a, **_kw: None)
    consumer._work(ClosedConn(), object(), 10, json.dumps({"attachmentId": 42}).encode())

    monkeypatch.setattr(consumer, "process", lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("transient")))
    consumer._work(ClosedConn(), object(), 11, json.dumps({"attachmentId": 42}).encode())


class _FileService:
    """Fake file-service: records status updates, serves one download."""

    def __init__(self, monkeypatch, content=b"noi dung", filename="Quy%20%C4%91%E1%BB%8Bnh.txt", put_code=204, get_code=200):
        self.updates, self.urls = [], []

        def put(url, headers, json, timeout):
            assert headers == {"X-Internal-Token": "t"}
            self.urls.append(url)
            self.updates.append(json)
            return consumer.httpx.Response(put_code)

        def get(url, headers, timeout):
            assert headers == {"X-Internal-Token": "t"}
            self.urls.append(url)
            disposition = f"attachment; filename*=UTF-8''{filename}"
            return consumer.httpx.Response(get_code, content=content, headers={"Content-Disposition": disposition})

        monkeypatch.setattr(consumer.cfg, "FILE_SERVICE_URL", "http://files")
        monkeypatch.setattr(consumer.cfg, "INTERNAL_TOKEN", "t")
        monkeypatch.setattr(consumer.httpx, "put", put)
        monkeypatch.setattr(consumer.httpx, "get", get)


def test_process_file_reports_processing_then_completed(monkeypatch):
    service = _FileService(monkeypatch)
    consumer.process_file(5)
    assert service.updates == [{"status": "PROCESSING"}, {"status": "COMPLETED", "text": "noi dung"}]
    assert service.urls[:2] == ["http://files/internal/documents/5/ocr", "http://files/api/files/download/5"]


def test_process_file_unsupported_format_reports_failed(monkeypatch):
    service = _FileService(monkeypatch, filename="bang.xlsx")
    consumer.process_file(5)
    assert [u["status"] for u in service.updates] == ["PROCESSING", "FAILED"]
    assert ".xlsx" in service.updates[1]["error"]


def test_process_file_skips_finished_or_deleted_document(monkeypatch):
    service = _FileService(monkeypatch, put_code=409)
    consumer.process_file(5)
    assert len(service.urls) == 1


def test_process_file_failed_download_is_retried(monkeypatch):
    _FileService(monkeypatch, get_code=404)
    with pytest.raises(RuntimeError):
        consumer.process_file(5)


def test_work_passes_document_id_to_file_handler():
    seen, acked = [], []

    class Conn:
        def add_callback_threadsafe(self, callback):
            callback()

    class Channel:
        def basic_ack(self, tag):
            acked.append(tag)

    consumer._work(Conn(), Channel(), 3, b'{"documentId": 9}', "documentId", lambda job_id, queued_at=None: seen.append(job_id))
    assert seen == [9] and acked == [3]


@pytest.mark.parametrize(("image_status", "done_sent"), [(200, True), (409, True), (503, False)])
def test_process_uploads_pictures_before_done(monkeypatch, image_status, done_sent):
    calls = []

    def fake_put(url, headers=None, json=None, params=None, content=None, timeout=None):
        calls.append((url, params, content, json))
        status = image_status if "/images/" in url else 200
        return httpx.Response(status, request=httpx.Request("PUT", url))

    def fake_get(url, headers=None, timeout=None):
        return httpx.Response(200, content=b"%PDF", request=httpx.Request("GET", url))

    pictures = [extract.Picture(page=1, png=b"one"), extract.Picture(page=3, png=b"two")]
    monkeypatch.setattr(consumer.httpx, "put", fake_put)
    monkeypatch.setattr(consumer.httpx, "get", fake_get)
    monkeypatch.setattr(consumer.extract, "extract", lambda *a, **k: extract.Result("chu", 3, 0, pictures))

    if image_status >= 500:
        with pytest.raises(RuntimeError):
            consumer.process(5)
    else:
        consumer.process(5)

    uploads = [c for c in calls if "/images/" in c[0]]
    assert uploads[0][0].endswith("/internal/attachments/5/images/1")
    assert uploads[0][1:3] == ({"page": 1}, b"one")
    assert len(uploads) == (2 if image_status == 200 else 1)
    assert any((c[3] or {}).get("status") == "DONE" for c in calls) is done_sent


def test_run_forever_logs_missing_queue_once_then_debug(monkeypatch, caplog):
    attempts = 0

    class FakeChannel:
        def queue_declare(self, queue, passive=False):
            raise consumer.pika.exceptions.ChannelClosedByBroker(404, "NOT_FOUND")

    class FakeConn:
        is_open = True

        def channel(self):
            return FakeChannel()

        def close(self):
            pass

    def fake_connect(_params):
        nonlocal attempts
        attempts += 1
        if attempts >= 3:
            raise KeyboardInterrupt
        return FakeConn()

    monkeypatch.setattr(consumer.pika, "BlockingConnection", fake_connect)
    monkeypatch.setattr(consumer.time, "sleep", lambda _s: None)
    caplog.set_level("DEBUG", logger=consumer.logger.name)

    with pytest.raises(KeyboardInterrupt):
        consumer.run_forever(queue="file-service.ocr.jobs")

    msgs = [r for r in caplog.records if "is not available" in r.message]
    assert [r.levelname for r in msgs] == ["INFO", "DEBUG"]
