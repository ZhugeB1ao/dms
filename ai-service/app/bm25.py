"""Vietnamese lexical BM25 sparse vector encoder for Qdrant hybrid retrieval."""
import hashlib
import re
import unicodedata
from collections import Counter
from typing import Optional

from qdrant_client import models

from . import config as cfg

_WORD = re.compile(r"[^\W_]+")


def _syllables(text: str) -> list[str]:
    return _WORD.findall(unicodedata.normalize("NFC", text).lower())


def bm25_tokens(text: str, tokenizer: Optional[str] = None) -> list[str]:
    tokenizer = tokenizer or cfg.BM25_TOKENIZER
    syllables = _syllables(text)
    if tokenizer == "syllable":
        return syllables
    if tokenizer == "syllable_bigram":
        return syllables + [f"{a}_{b}" for a, b in zip(syllables, syllables[1:])]
    raise ValueError(f"tokenizer must be one of {cfg.BM25_TOKENIZERS}, got '{tokenizer}'")


def _index(token: str) -> int:
    return int.from_bytes(hashlib.blake2b(token.encode("utf-8"), digest_size=4).digest(), "little")


def _vector(weights: dict[str, float]) -> models.SparseVector:
    merged: dict[int, float] = {}
    for token, weight in weights.items():
        i = _index(token)
        merged[i] = merged.get(i, 0.0) + weight
    indices = sorted(merged)
    return models.SparseVector(indices=indices, values=[merged[i] for i in indices])


def bm25_doc_vector(
    text: str, avg_len: Optional[float] = None, tokenizer: Optional[str] = None
) -> models.SparseVector:
    tokens = bm25_tokens(text, tokenizer)
    k1, b = cfg.BM25_K1, cfg.BM25_B
    norm = k1 * (1 - b + b * len(tokens) / (avg_len or cfg.BM25_AVG_LEN))
    return _vector({token: tf * (k1 + 1) / (tf + norm) for token, tf in Counter(tokens).items()})


def doc_vectors(text: str, avg_len: Optional[float] = None, tokenizer: Optional[str] = None) -> dict[str, models.SparseVector]:
    vec = bm25_doc_vector(text, avg_len, tokenizer)
    return {cfg.BM25_VECTOR_NAME: vec} if vec.indices else {}


def bm25_query_vector(text: str) -> models.SparseVector:
    return _vector({token: 1.0 for token in bm25_tokens(text)})
