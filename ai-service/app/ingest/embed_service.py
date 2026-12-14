"""Embed document/attachment text and upsert into Qdrant with full DMS ACL payload."""
import logging
import threading
import uuid
from typing import Iterable, Optional

from qdrant_client import QdrantClient, models

from .. import bm25
from .. import config as cfg
from .. import qdrant_setup
from ..models import encoders
from . import chunker

log = logging.getLogger("uvicorn.error")

_qdrant: Optional[QdrantClient] = None
_write_lock = threading.RLock()


def _get_qdrant() -> QdrantClient:
    global _qdrant
    if _qdrant is None:
        _qdrant = QdrantClient(url=cfg.QDRANT_URL)
    return _qdrant


def _ensure_collection(client: QdrantClient) -> None:
    if client.collection_exists(cfg.QDRANT_COLLECTION):
        qdrant_setup.ensure_payload_indexes(client, cfg.QDRANT_COLLECTION)
        return
    qdrant_setup.ensure_alias(client)
    if qdrant_setup.alias_target(client) is not None:
        qdrant_setup.ensure_payload_indexes(client, cfg.QDRANT_COLLECTION)
        return
    log.info("Creating collection '%s' (alias '%s')...", cfg.QDRANT_INITIAL_COLLECTION, cfg.QDRANT_COLLECTION)
    qdrant_setup.create_collection(client, cfg.QDRANT_INITIAL_COLLECTION)
    qdrant_setup.point_alias(client, cfg.QDRANT_INITIAL_COLLECTION)


def _delete_by_field(field_name: str, value: int) -> int:
    client = _get_qdrant()
    if hasattr(client, "collection_exists") and not client.collection_exists(cfg.QDRANT_COLLECTION):
        return 0
    with _write_lock:
        client.delete(
            collection_name=cfg.QDRANT_COLLECTION,
            points_selector=models.FilterSelector(
                filter=models.Filter(
                    must=[models.FieldCondition(key=field_name, match=models.MatchValue(value=value))]
                )
            ),
        )
    return 1


def delete_attachment_vectors(attachment_id: int) -> int:
    return _delete_by_field(cfg.FIELD_ATTACHMENT_ID, attachment_id)


def delete_document_vectors(document_id: int) -> int:
    return _delete_by_field(cfg.FIELD_DOCUMENT_ID, document_id)


def delete_file_vectors(file_id: int) -> int:
    return _delete_by_field(cfg.FIELD_FILE_ID, file_id)


def prune_file_vectors(keep_ids: Iterable[int]) -> None:
    """Delete vectors of file-service documents that no longer exist; DMS vectors are never touched."""
    client = _get_qdrant()
    if not client.collection_exists(cfg.QDRANT_COLLECTION):
        return
    spare = [models.IsEmptyCondition(is_empty=models.PayloadField(key=cfg.FIELD_FILE_ID))]
    keep = [int(x) for x in keep_ids]
    if keep:
        spare.append(models.FieldCondition(key=cfg.FIELD_FILE_ID, match=models.MatchAny(any=keep)))
    with _write_lock:
        client.delete(
            collection_name=cfg.QDRANT_COLLECTION,
            points_selector=models.FilterSelector(filter=models.Filter(must_not=spare)),
        )


def embed_file(file_id: int, title: str, text: str) -> dict:
    """Index a file-service document so that only ADMIN can retrieve it.

    No owner, department or assignee: build_acl_filter then matches it for ADMIN alone (through the status).
    """
    return embed_attachment(
        document_id=None,
        attachment_id=None,
        file_id=file_id,
        file_name=title,
        summary="",
        text=text,
        department_id=None,
        owner_id=None,
        status="PUBLISHED",
    )


def embed_attachment(
    *,
    document_id: Optional[int],
    attachment_id: Optional[int],
    file_name: str,
    summary: str,
    text: str,
    department_id: Optional[int],
    owner_id: Optional[int],
    assignee_ids: Optional[Iterable[int]] = None,
    status: str = "DRAFT",
    direction: str = "INTERNAL",
    file_id: Optional[int] = None,
    approver_department_id: Optional[int] = None,
    viewer_department_ids: Optional[Iterable[int]] = None,
) -> dict:
    """Chunk text, encode dense + BM25, delete stale vectors, and upsert with ACL payload."""
    if not text or not text.strip():
        log.warning("embed_attachment: empty text for doc=%s att=%s, skipping.", document_id, attachment_id)
        return {"upserted": 0, "paragraphs": 0}

    label = file_name or summary or f"document_{document_id if file_id is None else file_id}"
    chunks = chunker.chunk_document(text, label)
    paragraphs = [c.text for c in chunks]
    if not paragraphs:
        return {"upserted": 0, "paragraphs": 0}

    client = _get_qdrant()
    _ensure_collection(client)
    all_dense = encoders.encode_texts(paragraphs)

    assignees = [int(x) for x in (assignee_ids or [])]
    viewers = [int(x) for x in (viewer_department_ids or [])]
    total_upserted = 0
    with _write_lock:
        if file_id is not None:
            delete_file_vectors(file_id)
        elif attachment_id is not None:
            delete_attachment_vectors(attachment_id)
        else:
            delete_document_vectors(document_id)

        for batch_start in range(0, len(paragraphs), cfg.UPSERT_BATCH_SIZE):
            batch = paragraphs[batch_start : batch_start + cfg.UPSERT_BATCH_SIZE]
            dense_vecs = all_dense[batch_start : batch_start + len(batch)]
            points = []
            for i, (para, dvec) in enumerate(zip(batch, dense_vecs, strict=True)):
                payload = {
                    cfg.FIELD_DOCUMENT_ID: int(document_id) if document_id is not None else None,
                    cfg.FIELD_ATTACHMENT_ID: int(attachment_id) if attachment_id is not None else None,
                    cfg.FIELD_FILE_NAME: file_name,
                    cfg.FIELD_SUMMARY: summary,
                    cfg.FIELD_DEPARTMENT_ID: int(department_id) if department_id is not None else None,
                    cfg.FIELD_OWNER_ID: int(owner_id) if owner_id is not None else None,
                    cfg.FIELD_ASSIGNEE_IDS: assignees,
                    cfg.FIELD_APPROVER_DEPARTMENT_ID: int(approver_department_id) if approver_department_id is not None else None,
                    cfg.FIELD_VIEWER_DEPARTMENT_IDS: viewers,
                    cfg.FIELD_STATUS: status,
                    cfg.FIELD_DIRECTION: direction,
                    cfg.FIELD_TEXT: para,
                    cfg.FIELD_PARAGRAPH_INDEX: batch_start + i,
                }
                # shortcut: file_id has no payload index; add one in ensure_payload_indexes if file deletes get slow.
                if file_id is not None:
                    payload[cfg.FIELD_FILE_ID] = int(file_id)
                vector = {cfg.DENSE_VECTOR_NAME: dvec.tolist(), **bm25.doc_vectors(para)}
                points.append(models.PointStruct(id=str(uuid.uuid4()), vector=vector, payload=payload))

            client.upsert(collection_name=cfg.QDRANT_COLLECTION, points=points)
            total_upserted += len(points)

    return {"upserted": total_upserted, "paragraphs": len(paragraphs)}
