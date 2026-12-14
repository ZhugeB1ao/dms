"""Qdrant collection schema, ACL payload indexes, aliases, and hybrid leg validation."""
import logging
from typing import Iterable, Optional

from qdrant_client import QdrantClient, models

from . import config as cfg

log = logging.getLogger("uvicorn.error")


def create_collection(client: QdrantClient, name: str) -> None:
    """Create hybrid dense + BM25 collection with DMS ACL payload indexes."""
    client.create_collection(
        collection_name=name,
        vectors_config={
            cfg.DENSE_VECTOR_NAME: models.VectorParams(
                size=cfg.EMBED_DIM,
                distance=models.Distance.COSINE,
                hnsw_config=models.HnswConfigDiff(m=cfg.HNSW_M, ef_construct=cfg.HNSW_EF_CONSTRUCT),
                on_disk=False,
            )
        },
        sparse_vectors_config={
            cfg.BM25_VECTOR_NAME: models.SparseVectorParams(
                index=models.SparseIndexParams(on_disk=False), modifier=models.Modifier.IDF
            ),
        },
        optimizers_config=models.OptimizersConfigDiff(indexing_threshold=cfg.INDEXING_THRESHOLD),
    )
    ensure_payload_indexes(client, name)


def ensure_payload_indexes(client: QdrantClient, name: str) -> None:
    """Idempotently create Qdrant payload indexes for mandatory ACL and document fields."""
    for field in (
        cfg.FIELD_DOCUMENT_ID,
        cfg.FIELD_ATTACHMENT_ID,
        cfg.FIELD_DEPARTMENT_ID,
        cfg.FIELD_OWNER_ID,
        cfg.FIELD_ASSIGNEE_IDS,
        cfg.FIELD_APPROVER_DEPARTMENT_ID,
        cfg.FIELD_VIEWER_DEPARTMENT_IDS,
    ):
        client.create_payload_index(name, field_name=field, field_schema=models.PayloadSchemaType.INTEGER)
    for field in (cfg.FIELD_STATUS, cfg.FIELD_DIRECTION):
        client.create_payload_index(name, field_name=field, field_schema=models.PayloadSchemaType.KEYWORD)


def alias_target(client: QdrantClient, alias: Optional[str] = None) -> Optional[str]:
    alias = alias or cfg.QDRANT_COLLECTION
    return next((a.collection_name for a in client.get_aliases().aliases if a.alias_name == alias), None)


def point_alias(client: QdrantClient, collection: str, alias: Optional[str] = None) -> None:
    alias = alias or cfg.QDRANT_COLLECTION
    ops = [models.CreateAliasOperation(create_alias=models.CreateAlias(collection_name=collection, alias_name=alias))]
    if alias_target(client, alias) is not None:
        ops.insert(0, models.DeleteAliasOperation(delete_alias=models.DeleteAlias(alias_name=alias)))
    client.update_collection_aliases(change_aliases_operations=ops)


def ensure_alias(client: QdrantClient) -> None:
    if alias_target(client) is None and client.collection_exists(cfg.QDRANT_INITIAL_COLLECTION):
        point_alias(client, cfg.QDRANT_INITIAL_COLLECTION)
        log.info("Attached alias '%s' to collection '%s'", cfg.QDRANT_COLLECTION, cfg.QDRANT_INITIAL_COLLECTION)


def vector_names(client: QdrantClient, name: str) -> set[str]:
    params = client.get_collection(name).config.params
    dense = set(params.vectors) if isinstance(params.vectors, dict) else set()
    return dense | set(params.sparse_vectors or {})


def missing_legs(client: QdrantClient, name: str, legs: Iterable[str]) -> list[str]:
    present = vector_names(client, name)
    return [leg for leg in legs if cfg.HYBRID_LEG_VECTORS[leg] not in present]


def validate_legs(client: QdrantClient, name: Optional[str] = None, legs: Optional[Iterable[str]] = None) -> None:
    name = name or cfg.QDRANT_COLLECTION
    legs = tuple(legs or cfg.HYBRID_LEGS)
    try:
        if not client.collection_exists(name):
            log.info("Collection '%s' does not exist yet; it will be created on first embed.", name)
            return
        missing = missing_legs(client, name, legs)
    except Exception as e:
        log.warning("Could not validate hybrid legs for '%s' (%s): %s", name, cfg.QDRANT_URL, e)
        return
    if missing:
        raise RuntimeError(f"Collection '{name}' is missing vectors for legs: {', '.join(missing)}")
    log.info("Hybrid legs active: %s (collection '%s')", ", ".join(legs), name)
