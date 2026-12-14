import httpx
import numpy as np
import pytest
from qdrant_client import QdrantClient, models

from app import bm25
from app import config as cfg
from app import qdrant_setup
from app.identity import Caller
from app.llm import groq_client
from app.models import encoders
from app.rag import query_model as qm


def _unit_vec(seed: int, dim: int = 1024) -> list[float]:
    rng = np.random.default_rng(seed)
    vec = rng.normal(size=dim).astype(np.float32)
    vec /= np.linalg.norm(vec)
    return vec.tolist()


@pytest.fixture
def qdrant_acl_client(monkeypatch):
    client = QdrantClient(":memory:")
    qdrant_setup.create_collection(client, cfg.QDRANT_COLLECTION)

    docs = [
        # Dept 1 own DRAFT by employee 10
        {
            "id": 101,
            "document_id": 1,
            "attachment_id": 11,
            "file_name": "dept1_emp10_draft.pdf",
            "summary": "Dept 1 employee 10 draft",
            "department_id": 1,
            "owner_id": 10,
            "assignee_ids": [],
            "status": "DRAFT",
            "direction": "INTERNAL",
            "text": "Noi dung du thao noi bo phong 1 cua nhan vien 10",
            "paragraph_index": 0,
        },
        # Dept 1 PENDING_PUBLICATION owned by 20, assigned to 30
        {
            "id": 102,
            "document_id": 2,
            "attachment_id": 12,
            "file_name": "dept1_pending.pdf",
            "summary": "Dept 1 pending publication",
            "department_id": 1,
            "owner_id": 20,
            "assignee_ids": [30],
            "status": "PENDING_PUBLICATION",
            "direction": "INCOMING",
            "text": "Cong van cho cong bo phong 1",
            "paragraph_index": 0,
        },
        # Dept 1 PUBLISHED owned by employee 20
        {
            "id": 103,
            "document_id": 3,
            "attachment_id": 13,
            "file_name": "dept1_published.pdf",
            "summary": "Dept 1 published",
            "department_id": 1,
            "owner_id": 20,
            "assignee_ids": [],
            "status": "PUBLISHED",
            "direction": "OUTGOING",
            "text": "Thong bao ban hanh chinh thuc cua phong 1",
            "paragraph_index": 0,
        },
        # Dept 1 colleague DRAFT (owner 20, assignee 10 ignored while DRAFT)
        {
            "id": 104,
            "document_id": 4,
            "attachment_id": 14,
            "file_name": "dept1_colleague_draft.pdf",
            "summary": "Dept 1 colleague draft",
            "department_id": 1,
            "owner_id": 20,
            "assignee_ids": [10],
            "status": "DRAFT",
            "direction": "INTERNAL",
            "text": "Du thao rieng cua nhan vien 20 phong 1",
            "paragraph_index": 0,
        },
        # Dept 2 DRAFT (owner 99)
        {
            "id": 201,
            "document_id": 5,
            "attachment_id": 15,
            "file_name": "dept2_draft.pdf",
            "summary": "Dept 2 draft",
            "department_id": 2,
            "owner_id": 99,
            "assignee_ids": [],
            "status": "DRAFT",
            "direction": "INTERNAL",
            "text": "Du thao noi bo bi mat cua phong 2",
            "paragraph_index": 0,
        },
        # Dept 2 PUBLISHED (owner 99)
        {
            "id": 202,
            "document_id": 6,
            "attachment_id": 16,
            "file_name": "dept2_published.pdf",
            "summary": "Dept 2 published",
            "department_id": 2,
            "owner_id": 99,
            "assignee_ids": [],
            "status": "PUBLISHED",
            "direction": "OUTGOING",
            "text": "Quyet dinh ban hanh cong khai cua phong 2",
            "paragraph_index": 0,
        },
        # Dept 2 PENDING_PUBLICATION assigned to employee 10 in Dept 1 as approver
        {
            "id": 203,
            "document_id": 7,
            "attachment_id": 17,
            "file_name": "dept2_approver_10.pdf",
            "summary": "Cross-dept assigned to employee 10",
            "department_id": 2,
            "owner_id": 99,
            "assignee_ids": [10],
            "status": "PENDING_PUBLICATION",
            "direction": "INCOMING",
            "text": "Cong van phong 2 gui nhan vien 10 duyet",
            "paragraph_index": 0,
        },
        # Admin user 1 own DRAFT
        {
            "id": 301,
            "document_id": 8,
            "attachment_id": 18,
            "file_name": "admin_own_draft.pdf",
            "summary": "Admin own draft",
            "department_id": 1,
            "owner_id": 1,
            "assignee_ids": [],
            "status": "DRAFT",
            "direction": "INTERNAL",
            "text": "Du thao rieng cua quan tri vien",
            "paragraph_index": 0,
        },
    ]

    points = [
        models.PointStruct(
            id=d["id"],
            vector={
                cfg.DENSE_VECTOR_NAME: _unit_vec(1),
                **bm25.doc_vectors(d["text"]),
            },
            payload={k: v for k, v in d.items() if k != "id"},
        )
        for d in docs
    ]
    client.upsert(collection_name=cfg.QDRANT_COLLECTION, points=points)

    monkeypatch.setattr(qm, "get_qdrant", lambda: client)
    monkeypatch.setattr(
        encoders,
        "encode_texts",
        lambda texts, batch_size=None: np.array([_unit_vec(1) for _ in texts], dtype=np.float32),
    )
    return client


def _scroll_doc_ids(client: QdrantClient, caller: Caller) -> set[int]:
    flt = qm.build_acl_filter(caller)
    points, _ = client.scroll(
        collection_name=cfg.QDRANT_COLLECTION,
        scroll_filter=flt,
        limit=100,
        with_payload=True,
    )
    return {p.payload["document_id"] for p in points}


def _query_dense_doc_ids(client: QdrantClient, caller: Caller) -> set[int]:
    flt = qm.build_acl_filter(caller)
    res = client.query_points(
        collection_name=cfg.QDRANT_COLLECTION,
        query=_unit_vec(1),
        using=cfg.DENSE_VECTOR_NAME,
        query_filter=flt,
        limit=100,
        with_payload=True,
    )
    return {p.payload["document_id"] for p in res.points}


def test_employee_acl_filter_in_memory_qdrant(qdrant_acl_client):
    emp = Caller(user_id=10, role="EMPLOYEE", department_id=1)

    expected = {1, 2, 3, 7}  # own DRAFT (1), dept1 PENDING (2), dept1 PUBLISHED (3), assigned cross-dept PENDING (7)
    forbidden = {4, 5, 6, 8}  # colleague/other DRAFTs (4,5,8), cross-dept unassigned PUBLISHED (6)

    assert _scroll_doc_ids(qdrant_acl_client, emp) == expected
    assert _query_dense_doc_ids(qdrant_acl_client, emp) == expected

    hits = qm.retrieve("cong van noi bo phong", caller=emp, top_k=20)
    retrieved_doc_ids = {h["payload"]["document_id"] for h in hits}
    assert retrieved_doc_ids == expected
    assert retrieved_doc_ids.isdisjoint(forbidden)

    emp_dept2 = Caller(user_id=88, role="EMPLOYEE", department_id=2)
    assert _scroll_doc_ids(qdrant_acl_client, emp_dept2) == {6, 7}


def test_manager_acl_filter_in_memory_qdrant(qdrant_acl_client):
    mgr = Caller(user_id=50, role="MANAGER", department_id=1)

    expected = {2, 3}  # same-dept non-DRAFT docs (PENDING_PUBLICATION=2, PUBLISHED=3)
    forbidden = {1, 4, 5, 6, 7, 8}  # colleague DRAFTs (1,4), cross-dept unassigned/other (5,6,7,8)

    assert _scroll_doc_ids(qdrant_acl_client, mgr) == expected
    assert _query_dense_doc_ids(qdrant_acl_client, mgr) == expected

    hits = qm.retrieve("du thao bi mat phong 2", caller=mgr, top_k=20)
    retrieved_doc_ids = {h["payload"]["document_id"] for h in hits}
    assert retrieved_doc_ids == expected
    assert retrieved_doc_ids.isdisjoint(forbidden)


def test_admin_acl_filter_sees_non_draft_and_own_draft(qdrant_acl_client):
    admin = Caller(user_id=1, role="ADMIN", department_id=None)

    expected = {2, 3, 6, 7, 8}  # all non-DRAFT (2,3,6,7) + own DRAFT (8), never others' DRAFTs (1,4,5)
    assert qm.build_acl_filter(admin) is not None
    assert _scroll_doc_ids(qdrant_acl_client, admin) == expected
    assert _query_dense_doc_ids(qdrant_acl_client, admin) == expected

    hits = qm.retrieve("cong van du thao", caller=admin, top_k=20)
    assert {h["payload"]["document_id"] for h in hits} == expected


def test_missing_identity_fields_fail_closed():
    for bad in (
        Caller(user_id=None, role="ADMIN", department_id=None),
        Caller(user_id=None, role="MANAGER", department_id=1),
        Caller(user_id=10, role="MANAGER", department_id=None),
        Caller(user_id=10, role="EMPLOYEE", department_id=None),
    ):
        with pytest.raises(PermissionError):
            qm.build_acl_filter(bad)


@pytest.mark.parametrize("bad_role", ["GUEST", "USER", "", "SUPERADMIN", None])
def test_unknown_role_raises_permission_error_fail_closed(bad_role):
    caller = Caller(user_id=10, role=bad_role, department_id=1)
    with pytest.raises(PermissionError):
        qm.build_acl_filter(caller)


def test_none_caller_raises_permission_error_fail_closed():
    with pytest.raises(PermissionError):
        qm.build_acl_filter(None)


def test_acl_filter_applied_to_every_hybrid_prefetch_leg(monkeypatch):
    captured = []

    class SpyQdrant:
        def query_points(self, collection, **kwargs):
            captured.append(kwargs)
            return type("Res", (), {"points": []})()

    monkeypatch.setattr(qm, "get_qdrant", lambda: SpyQdrant())
    monkeypatch.setattr(
        encoders,
        "encode_texts",
        lambda texts, batch_size=None: np.ones((len(texts), 1024), dtype=np.float32),
    )

    emp = Caller(user_id=10, role="EMPLOYEE", department_id=1)
    qm.retrieve("cong van ban hanh", caller=emp, alt_question="thong bao noi bo")

    assert len(captured) == 1
    prefetches = captured[0]["prefetch"]
    assert len(prefetches) == 4  # 2 queries x (dense + bm25)
    expected_filter = qm.build_acl_filter(emp)
    for pf in prefetches:
        assert pf.filter == expected_filter


def test_stored_acl_is_rechecked_with_document_service_and_fails_closed(qdrant_acl_client, monkeypatch):
    monkeypatch.setattr(cfg, "RERANK_ENABLED", False)
    monkeypatch.setattr(qm.query_rewrite, "rewrite", lambda question: None)
    asked = []

    def fake_post(url, json=None, headers=None, timeout=None):
        asked.append(json)
        return httpx.Response(200, json=[13], request=httpx.Request("POST", url))

    monkeypatch.setattr(qm.httpx, "post", fake_post)
    emp = Caller(user_id=10, role="EMPLOYEE", department_id=1)

    assert [h["attachment_id"] for h in qm.find_hits("thong bao phong 1", emp, top_k=20)] == [13]
    assert asked[0]["userId"] == 10 and sorted(asked[0]["attachmentIds"]) == [11, 12, 13, 17]

    monkeypatch.setattr(qm.httpx, "post", lambda url, **kw: httpx.Response(503, request=httpx.Request("POST", url)))
    with pytest.raises(httpx.HTTPStatusError):
        qm.find_hits("thong bao phong 1", emp)


def test_recipient_approving_department_and_incoming_assignee_match_the_document_rules():
    client = QdrantClient(":memory:")
    qdrant_setup.create_collection(client, cfg.QDRANT_COLLECTION)
    rows = [
        {"document_id": 1, "status": "PUBLISHED", "department_id": 1, "viewer_department_ids": [2]},
        {"document_id": 2, "status": "PENDING_PUBLICATION", "department_id": 1, "approver_department_id": 2},
        {"document_id": 3, "status": "ASSIGNED", "department_id": 2, "assignee_ids": [21]},
    ]
    client.upsert(cfg.QDRANT_COLLECTION, points=[
        models.PointStruct(id=r["document_id"], vector={cfg.DENSE_VECTOR_NAME: _unit_vec(1)}, payload=r) for r in rows
    ])

    assert _scroll_doc_ids(client, Caller(user_id=20, role="EMPLOYEE", department_id=2)) == {1}
    assert _scroll_doc_ids(client, Caller(user_id=21, role="EMPLOYEE", department_id=2)) == {1, 3}
    assert _scroll_doc_ids(client, Caller(user_id=40, role="MANAGER", department_id=2)) == {1, 2, 3}
    assert _scroll_doc_ids(client, Caller(user_id=1, role="ADMIN", department_id=None)) == {1, 2, 3}


def test_rate_limiter_gives_up_instead_of_queueing_for_ever():
    now = [0.0]
    limiter = groq_client.RateLimiter(1, 1000, clock=lambda: now[0], sleep=lambda s: now.__setitem__(0, now[0] + s))
    limiter.acquire(10)

    with pytest.raises(groq_client.GroqError):
        limiter.acquire(10, max_wait=30)
    assert now[0] == 0.0

    limiter.acquire(10, max_wait=60)
    assert now[0] == 60.0
