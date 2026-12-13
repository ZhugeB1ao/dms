import numpy as np
import pytest
from qdrant_client import QdrantClient, models

from app import bm25
from app import config as cfg
from app import qdrant_setup
from app.identity import Caller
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
        # Dept 1 assigned to employee 10 (owned by someone else, DRAFT)
        {
            "id": 102,
            "document_id": 2,
            "attachment_id": 12,
            "file_name": "dept1_assigned_to_10.pdf",
            "summary": "Assigned to employee 10",
            "department_id": 1,
            "owner_id": 20,
            "assignee_ids": [10, 30],
            "status": "DRAFT",
            "direction": "INCOMING",
            "text": "Cong van giao cho nhan vien 10 xu ly",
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
        # Dept 1 colleague DRAFT (owner 20, not assigned to 10)
        {
            "id": 104,
            "document_id": 4,
            "attachment_id": 14,
            "file_name": "dept1_colleague_draft.pdf",
            "summary": "Dept 1 colleague draft",
            "department_id": 1,
            "owner_id": 20,
            "assignee_ids": [30],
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

    expected = {1, 2, 3}  # own DRAFT (1), assigned (2), dept 1 PUBLISHED (3)
    forbidden = {4, 5, 6}  # colleague dept 1 DRAFT (4), dept 2 DRAFT (5), dept 2 PUBLISHED (6)

    assert _scroll_doc_ids(qdrant_acl_client, emp) == expected
    assert _query_dense_doc_ids(qdrant_acl_client, emp) == expected

    hits = qm.retrieve("cong van noi bo phong", caller=emp, top_k=20)
    retrieved_doc_ids = {h["payload"]["document_id"] for h in hits}
    assert retrieved_doc_ids == expected
    assert retrieved_doc_ids.isdisjoint(forbidden)


def test_manager_acl_filter_in_memory_qdrant(qdrant_acl_client):
    mgr = Caller(user_id=50, role="MANAGER", department_id=1)

    expected = {1, 2, 3, 4, 6}  # all dept 1 (1,2,3,4) + dept 2 PUBLISHED (6)
    forbidden = {5}  # dept 2 DRAFT (5)

    assert _scroll_doc_ids(qdrant_acl_client, mgr) == expected
    assert _query_dense_doc_ids(qdrant_acl_client, mgr) == expected

    hits = qm.retrieve("du thao bi mat phong 2", caller=mgr, top_k=20)
    retrieved_doc_ids = {h["payload"]["document_id"] for h in hits}
    assert retrieved_doc_ids == expected
    assert retrieved_doc_ids.isdisjoint(forbidden)


def test_admin_acl_filter_sees_all_documents(qdrant_acl_client):
    admin = Caller(user_id=1, role="ADMIN", department_id=None)

    assert qm.build_acl_filter(admin) is None
    assert _scroll_doc_ids(qdrant_acl_client, admin) == {1, 2, 3, 4, 5, 6}
    assert _query_dense_doc_ids(qdrant_acl_client, admin) == {1, 2, 3, 4, 5, 6}

    hits = qm.retrieve("cong van du thao", caller=admin, top_k=20)
    assert {h["payload"]["document_id"] for h in hits} == {1, 2, 3, 4, 5, 6}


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
