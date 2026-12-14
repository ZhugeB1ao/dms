"""Hybrid RAG pipeline with mandatory Qdrant ACL enforcement and optional CrossEncoder reranking."""
from typing import Optional

import httpx
from qdrant_client import QdrantClient, models

from .. import bm25
from .. import config as cfg
from .. import texts
from ..identity import Caller
from ..llm import groq_client
from ..models import encoders
from ..router import guard
from . import query_rewrite

NO_RESULT_ANSWER = cfg.NO_RESULT_ANSWER

BASE_SYSTEM_PROMPT = texts.read_text("answer_system.txt")
SYSTEM_PROMPT = guard.harden_prompt(BASE_SYSTEM_PROMPT)

_qdrant: Optional[QdrantClient] = None


def get_qdrant() -> QdrantClient:
    global _qdrant
    if _qdrant is None:
        _qdrant = QdrantClient(url=cfg.QDRANT_URL)
    return _qdrant


def build_acl_filter(caller: Optional[Caller]) -> models.Filter:
    """Build mandatory fail-closed Qdrant ACL filter matching DocumentService.visibleTo."""
    if caller is None or caller.user_id is None:
        raise PermissionError("Caller with user_id is required for ACL filtering")
    role = (caller.role or "").strip().upper()

    def has(key: str, value: int):
        return models.FieldCondition(key=key, match=models.MatchValue(value=value))

    def in_status(statuses):
        return models.FieldCondition(key=cfg.FIELD_STATUS, match=models.MatchAny(any=list(statuses)))

    mine = has(cfg.FIELD_OWNER_ID, caller.user_id)
    if role == "ADMIN":
        return models.Filter(should=[mine, in_status(cfg.VISIBLE_NON_DRAFT_STATUSES + cfg.INCOMING_STATUSES)])
    if role not in ("MANAGER", "EMPLOYEE"):
        raise PermissionError(f"Unsupported caller role: {caller.role!r}")
    if caller.department_id is None:
        raise PermissionError(f"{role} caller must have department_id")
    assigned = has(cfg.FIELD_ASSIGNEE_IDS, caller.user_id)
    drafted = [
        has(cfg.FIELD_DEPARTMENT_ID, caller.department_id),
        assigned,
        has(cfg.FIELD_VIEWER_DEPARTMENT_IDS, caller.department_id),
    ]
    incoming = [assigned]
    if role == "MANAGER":
        drafted.append(has(cfg.FIELD_APPROVER_DEPARTMENT_ID, caller.department_id))
        incoming.append(has(cfg.FIELD_DEPARTMENT_ID, caller.department_id))
    return models.Filter(
        should=[
            mine,
            models.Filter(must=[in_status(cfg.VISIBLE_NON_DRAFT_STATUSES), models.Filter(should=drafted)]),
            models.Filter(must=[in_status(cfg.INCOMING_STATUSES), models.Filter(should=incoming)]),
        ]
    )


def _query_legs(question: str, legs) -> dict:
    queries = {}
    for leg in legs:
        if leg == "dense":
            queries[leg] = encoders.encode_texts([question])[0].tolist()
        elif leg == "bm25":
            vec = bm25.bm25_query_vector(question)
            if vec.indices:
                queries[leg] = vec
        else:
            raise ValueError(f"HYBRID_LEGS only accepts 'dense' and 'bm25', got '{leg}'")
    return queries


def _legs(question: str) -> dict:
    return _query_legs(question, cfg.HYBRID_LEGS) or _query_legs(question, ("dense",))


def _leg_prefetch(leg: str, query, flt: Optional[models.Filter], ef: models.SearchParams, top_k: int):
    return models.Prefetch(
        query=query,
        using=cfg.HYBRID_LEG_VECTORS[leg],
        filter=flt,
        limit=top_k,
        **({"params": ef} if leg == "dense" else {}),
    )


def _qdrant_hits(points) -> list[dict]:
    hits = []
    for p in points:
        payload = p.payload or {}
        file_name = payload.get(cfg.FIELD_FILE_NAME) or payload.get("source") or ""
        summary = payload.get(cfg.FIELD_SUMMARY) or ""
        if summary and file_name and summary != file_name:
            source = f"{summary} ({file_name})"
        else:
            source = file_name or summary
        hits.append(
            {
                "id": p.id,
                "document_id": payload.get(cfg.FIELD_DOCUMENT_ID),
                "attachment_id": payload.get(cfg.FIELD_ATTACHMENT_ID),
                "file_name": file_name,
                "summary": summary,
                "source": source,
                "text": payload.get(cfg.FIELD_TEXT, ""),
                "payload": payload,
                "retrieval_score": float(p.score),
                "rerank_score": None,
            }
        )
    return hits


def retrieve(
    question: str,
    caller: Caller,
    top_k: Optional[int] = None,
    alt_question: Optional[str] = None,
) -> list[dict]:
    """Hybrid dense + BM25 RRF retrieval with mandatory ACL filter on every query leg."""
    acl_filter = build_acl_filter(caller)
    limit = top_k or cfg.TOP_K_RETRIEVAL
    search_texts = [question] + ([alt_question] if alt_question and alt_question != question else [])
    legs = [(leg, query) for text in search_texts for leg, query in _legs(text).items()]
    ef = models.SearchParams(hnsw_ef=cfg.HNSW_EF)
    qdrant = get_qdrant()
    if hasattr(qdrant, "collection_exists") and not qdrant.collection_exists(cfg.QDRANT_COLLECTION):
        return []

    if len(legs) == 1:
        (leg, query), = legs
        res = qdrant.query_points(
            cfg.QDRANT_COLLECTION,
            query=query,
            using=cfg.HYBRID_LEG_VECTORS[leg],
            query_filter=acl_filter,
            limit=limit,
            with_payload=True,
            **({"search_params": ef} if leg == "dense" else {}),
        )
    else:
        res = qdrant.query_points(
            cfg.QDRANT_COLLECTION,
            prefetch=[_leg_prefetch(leg, query, acl_filter, ef, limit) for leg, query in legs],
            query=models.FusionQuery(fusion=models.Fusion.RRF),
            limit=limit,
            with_payload=True,
        )
    return _qdrant_hits(res.points)


def rerank(question: str, hits: list[dict], top_k: Optional[int] = None, alt_question: Optional[str] = None) -> list[dict]:
    passages = [h["text"] for h in hits]
    scores = encoders.rerank_scores(question, passages)
    if alt_question:
        scores = [(a + b) / 2 for a, b in zip(scores, encoders.rerank_scores(alt_question, passages))]
    ranked = sorted(zip(hits, scores), key=lambda hs: hs[1], reverse=True)
    limit = top_k or cfg.TOP_K_RERANK
    return [{**h, "rerank_score": s} for h, s in ranked[:limit]]


def _still_readable(hits: list[dict], caller: Caller) -> list[dict]:
    """The ACL stored with a vector can lag behind (revoke, reassignment): document-service decides, fail closed."""
    ids = sorted({h["attachment_id"] for h in hits if h["attachment_id"] is not None})
    allowed = set()
    if ids:
        resp = httpx.post(
            f"{cfg.DOCUMENT_SERVICE_URL}/internal/attachments/readable",
            json={
                "userId": caller.user_id,
                "role": (caller.role or "").strip().upper(),
                "departmentId": caller.department_id or 0,
                "attachmentIds": ids,
            },
            headers={"X-Internal-Token": cfg.INTERNAL_TOKEN},
            timeout=10,
        )
        resp.raise_for_status()
        allowed = set(resp.json())
    # file-service vectors carry neither id and are already admin-only through the Qdrant filter
    return [
        h for h in hits
        if h["attachment_id"] in allowed or (h["attachment_id"] is None and h["document_id"] is None)
    ]


def find_hits(question: str, caller: Caller, top_k: Optional[int] = None) -> list[dict]:
    limit = top_k or cfg.TOP_K_RERANK
    alt = query_rewrite.rewrite(question)
    hits = retrieve(question, caller=caller, top_k=max(cfg.TOP_K_RETRIEVAL, limit), alt_question=alt)
    hits = _still_readable(hits, caller)
    if not hits:
        return []
    if not cfg.RERANK_ENABLED:
        return hits[:limit]
    reranked = rerank(question, hits, top_k=limit, alt_question=alt)
    return [h for h in reranked if h["rerank_score"] >= cfg.RERANK_MIN_SCORE]


def build_messages(question: str, hits: list[dict], history=None) -> list[dict]:
    user = guard.build_user_message(question, hits, history)
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}]


def generate_answer(question: str, hits: list[dict], history=None) -> str:
    return groq_client.chat(build_messages(question, hits, history))


def generate_answer_stream(question: str, hits: list[dict], history=None):
    return guard.vet_stream(groq_client.chat_stream(build_messages(question, hits, history)))


def ask(question: str, caller: Caller, top_k: Optional[int] = None, search_query: Optional[str] = None, history=None):
    hits = find_hits(search_query or question, caller=caller, top_k=top_k)
    if not hits:
        return NO_RESULT_ANSWER, [], False
    answer = generate_answer(question, hits, history)
    if not guard.vet_answer(answer):
        return cfg.GUARD_REFUSAL_ANSWER, [], False
    return answer, hits, True
