import httpx
import numpy as np
import pytest
from qdrant_client import QdrantClient, models

from app import config as cfg
from app.identity import Caller
from app.ingest import embed_consumer, embed_service
from app.models import encoders
from app.rag import query_model as qm


@pytest.fixture
def mem_qdrant(monkeypatch):
    client = QdrantClient(":memory:")
    monkeypatch.setattr(embed_service, "_get_qdrant", lambda: client)
    monkeypatch.setattr(
        encoders,
        "encode_texts",
        lambda texts, batch_size=None: np.ones((len(texts), cfg.EMBED_DIM), dtype=np.float32),
    )
    return client


def test_queue_topology_constants():
    assert embed_consumer.EMBED_EXCHANGE == "document-service.embed"
    assert embed_consumer.EMBED_QUEUE == "document-service.embed.jobs"
    assert embed_consumer.EMBED_ROUTING_KEY == "embed.jobs"
    assert embed_consumer.EMBED_DEAD_QUEUE == "document-service.embed.jobs.dead"
    assert embed_consumer.MAX_RETRIES == 3


def test_upsert_fetches_embed_context_with_internal_token_and_stores_full_acl(mem_qdrant, monkeypatch):
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "secret-internal-tok")
    monkeypatch.setattr(cfg, "DOCUMENT_SERVICE_URL", "http://document-service:8085")
    seen_requests = []

    def fake_get(url, timeout=30, headers=None):
        seen_requests.append((url, headers))
        return httpx.Response(
            200,
            json={
                "attachmentId": 42,
                "documentId": 10,
                "fileName": "circular.pdf",
                "summary": "Document summary",
                "ocrText": "Dieu 1. Quy dinh xu ly cong van noi bo.\nDieu 2. Thoi han phan hoi la 3 ngay.",
                "departmentId": 1,
                "ownerId": 10,
                "assigneeIds": [99, 105],
                "status": "PENDING_PUBLICATION",
                "direction": "INCOMING",
            },
            request=httpx.Request("GET", url),
        )

    monkeypatch.setattr(embed_consumer.httpx, "get", fake_get)

    embed_consumer._process_job({"attachmentId": 42, "documentId": 10, "action": "UPSERT"})

    assert seen_requests == [
        (
            "http://document-service:8085/internal/attachments/42/embed-context",
            {"X-Internal-Token": "secret-internal-tok"},
        )
    ]

    points, _ = mem_qdrant.scroll(collection_name=cfg.QDRANT_COLLECTION, limit=50, with_payload=True)
    assert len(points) >= 1
    payload = points[0].payload
    assert payload["document_id"] == 10
    assert payload["attachment_id"] == 42
    assert payload["file_name"] == "circular.pdf"
    assert payload["summary"] == "Document summary"
    assert payload["department_id"] == 1
    assert payload["owner_id"] == 10
    assert payload["assignee_ids"] == [99, 105]
    assert payload["status"] == "PENDING_PUBLICATION"
    assert payload["direction"] == "INCOMING"
    assert "Document summary" in payload["text"]
    assert "Quy dinh xu ly cong van noi bo" in payload["text"]
    assert payload["paragraph_index"] == 0


def test_upsert_replaces_existing_vectors_for_same_attachment_id(mem_qdrant, monkeypatch):
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "tok")

    def make_get(ocr_text):
        def fake_get(url, timeout=30, headers=None):
            return httpx.Response(
                200,
                json={
                    "attachmentId": 42,
                    "documentId": 10,
                    "fileName": "circular.pdf",
                    "summary": "Summary v2",
                    "ocrText": ocr_text,
                    "departmentId": 1,
                    "ownerId": 10,
                    "assigneeIds": [],
                    "status": "DRAFT",
                    "direction": "INTERNAL",
                },
                request=httpx.Request("GET", url),
            )
        return fake_get

    monkeypatch.setattr(embed_consumer.httpx, "get", make_get("Old extracted text"))
    embed_consumer._process_job({"attachmentId": 42, "documentId": 10, "action": "UPSERT"})

    monkeypatch.setattr(embed_consumer.httpx, "get", make_get("Brand new OCR text"))
    embed_consumer._process_job({"attachmentId": 42, "documentId": 10, "action": "UPSERT"})

    points, _ = mem_qdrant.scroll(collection_name=cfg.QDRANT_COLLECTION, limit=50, with_payload=True)
    texts = [p.payload["text"] for p in points]
    assert all("Brand new OCR text" in t for t in texts)
    assert all("Old extracted text" not in t for t in texts)


def test_upsert_404_skips_and_acks_cleanly(mem_qdrant, monkeypatch):
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "tok")

    def fake_get(url, timeout=30, headers=None):
        return httpx.Response(404, request=httpx.Request("GET", url))

    monkeypatch.setattr(embed_consumer.httpx, "get", fake_get)

    actions = []

    class FakeConn:
        def add_callback_threadsafe(self, fn):
            fn()

    class FakeCh:
        def basic_ack(self, delivery_tag):
            actions.append(("ack", delivery_tag))

        def basic_reject(self, delivery_tag, requeue):
            actions.append(("reject", delivery_tag, requeue))

    embed_consumer._work(FakeConn(), FakeCh(), 77, b'{"attachmentId": 42, "documentId": 10, "action": "UPSERT"}')
    assert actions == [("ack", 77)]


def test_delete_by_attachment_id_preserves_other_attachments(mem_qdrant):
    embed_service.embed_attachment(
        attachment_id=42,
        document_id=10,
        file_name="a.pdf",
        summary="Doc 10 A",
        text="Attachment 42 content",
        department_id=1,
        owner_id=10,
        assignee_ids=[],
        status="DRAFT",
        direction="INCOMING",
    )
    embed_service.embed_attachment(
        attachment_id=43,
        document_id=10,
        file_name="b.pdf",
        summary="Doc 10 B",
        text="Attachment 43 content",
        department_id=1,
        owner_id=10,
        assignee_ids=[],
        status="DRAFT",
        direction="INCOMING",
    )

    embed_consumer._process_job({"attachmentId": 42, "documentId": 10, "action": "DELETE"})

    points, _ = mem_qdrant.scroll(collection_name=cfg.QDRANT_COLLECTION, limit=50, with_payload=True)
    assert [p.payload["attachment_id"] for p in points] == [43]


def test_delete_by_document_id_removes_all_attachments_of_document(mem_qdrant):
    embed_service.embed_attachment(
        attachment_id=42,
        document_id=10,
        file_name="a.pdf",
        summary="Doc 10 A",
        text="Attachment 42 content",
        department_id=1,
        owner_id=10,
        assignee_ids=[],
        status="DRAFT",
        direction="INCOMING",
    )
    embed_service.embed_attachment(
        attachment_id=43,
        document_id=10,
        file_name="b.pdf",
        summary="Doc 10 B",
        text="Attachment 43 content",
        department_id=1,
        owner_id=10,
        assignee_ids=[],
        status="DRAFT",
        direction="INCOMING",
    )
    embed_service.embed_attachment(
        attachment_id=99,
        document_id=20,
        file_name="c.pdf",
        summary="Doc 20",
        text="Document 20 content",
        department_id=1,
        owner_id=10,
        assignee_ids=[],
        status="DRAFT",
        direction="INCOMING",
    )

    embed_consumer._process_job({"attachmentId": None, "documentId": 10, "action": "DELETE"})

    points, _ = mem_qdrant.scroll(collection_name=cfg.QDRANT_COLLECTION, limit=50, with_payload=True)
    assert [p.payload["document_id"] for p in points] == [20]


def _fake_file_text(monkeypatch, text):
    monkeypatch.setattr(cfg, "FILE_SERVICE_URL", "http://file-service:8086")
    monkeypatch.setattr(cfg, "INTERNAL_TOKEN", "tok")

    def fake_get(url, timeout=30, headers=None):
        assert url == "http://file-service:8086/api/files/10/text" and headers == {"X-Internal-Token": "tok"}
        return httpx.Response(200, json={"text": text}, request=httpx.Request("GET", url))

    monkeypatch.setattr(embed_consumer.httpx, "get", fake_get)


def _payloads(client):
    return [p.payload for p in client.scroll(cfg.QDRANT_COLLECTION, limit=100)[0]]


def _embed_dms_document_10():
    embed_service.embed_attachment(
        attachment_id=42, document_id=10, file_name="a.pdf", summary="", text="DMS content",
        department_id=1, owner_id=10, status="PUBLISHED",
    )


def test_file_upsert_is_visible_to_admin_only(mem_qdrant, monkeypatch):
    _fake_file_text(monkeypatch, "Dang ky phong hop truoc hai ngay.")

    embed_consumer._process_file_job({"documentId": 10, "source": "noi-quy.pdf", "action": "UPSERT"})

    def visible(caller):
        points, _ = mem_qdrant.scroll(cfg.QDRANT_COLLECTION, scroll_filter=qm.build_acl_filter(caller))
        return [p.payload[cfg.FIELD_FILE_NAME] for p in points]

    assert visible(Caller(user_id=1, role="ADMIN")) == ["noi-quy.pdf"]
    assert visible(Caller(user_id=1, role="MANAGER", department_id=1)) == []
    assert visible(Caller(user_id=10, role="EMPLOYEE", department_id=1)) == []


def test_file_delete_and_prune_never_touch_dms_vectors(mem_qdrant, monkeypatch):
    _fake_file_text(monkeypatch, "File content")
    _embed_dms_document_10()
    job = {"documentId": 10, "source": "f.txt", "action": "UPSERT"}
    embed_consumer._process_file_job(job)
    embed_consumer._process_file_job(job)  # redelivery replaces, never duplicates
    assert len(_payloads(mem_qdrant)) == 2

    embed_consumer._process_file_job({"documentId": 10, "action": "DELETE"})
    assert [p[cfg.FIELD_FILE_NAME] for p in _payloads(mem_qdrant)] == ["a.pdf"]

    embed_consumer._process_file_job(job)
    embed_consumer._process_file_job({"action": "PRUNE"})  # no keepIds: ignored
    embed_consumer._process_file_job({"action": "PRUNE", "keepIds": [10]})
    assert len(_payloads(mem_qdrant)) == 2
    embed_consumer._process_file_job({"action": "PRUNE", "keepIds": []})
    assert [p[cfg.FIELD_FILE_NAME] for p in _payloads(mem_qdrant)] == ["a.pdf"]


def test_failed_job_is_rejected_so_the_delivery_limit_counts(monkeypatch):
    monkeypatch.setattr(embed_consumer, "JOB_RETRY_DELAY", 0)
    actions = []

    class FakeConn:
        def add_callback_threadsafe(self, fn):
            fn()

    class FakeCh:
        def basic_reject(self, delivery_tag, requeue):
            actions.append(("reject", delivery_tag, requeue))

    def boom(body):
        raise RuntimeError("down")

    embed_consumer._work(FakeConn(), FakeCh(), 7, b"{}", boom)
    assert actions == [("reject", 7, True)]
