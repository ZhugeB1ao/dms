"""Lazy-loaded dense SentenceTransformer embedder and optional CrossEncoder reranker."""
import os
import threading

from .. import config as cfg

_embedder = None
_reranker = None
_reranker_on_cpu = False
_load_lock = threading.Lock()
_infer_lock = threading.Lock()


def is_embedder_loaded() -> bool:
    return _embedder is not None


def _device(configured: str | None) -> str:
    import torch

    return configured or ("cuda:0" if torch.cuda.is_available() else "cpu")


def _embedder_path() -> str:
    import torch
    from huggingface_hub import snapshot_download

    if os.path.exists(cfg.EMBED_MODEL):
        path = cfg.EMBED_MODEL
    else:
        path = snapshot_download(
            cfg.EMBED_MODEL,
            revision=cfg.EMBED_REVISION or None,
            ignore_patterns=["onnx/*", "imgs/*", "*.jpg", "flax_model.msgpack", "rust_model.ot", "tf_model.h5"],
        )

    bin_file = os.path.join(path, "pytorch_model.bin")
    st_file = os.path.join(path, "model.safetensors")
    if os.path.exists(bin_file) and not os.path.exists(st_file):
        from safetensors.torch import save_file

        save_file(torch.load(bin_file, map_location="cpu"), st_file)
    return path


def get_embedder():
    global _embedder
    with _load_lock:
        if _embedder is None:
            import torch
            from sentence_transformers import SentenceTransformer

            device = _device(cfg.EMBED_DEVICE)
            kwargs = {"dtype": torch.float16} if cfg.USE_FP16 and device.startswith("cuda") else {}
            model = SentenceTransformer(_embedder_path(), device=device, model_kwargs=kwargs)
            model.max_seq_length = cfg.EMBED_MAX_LENGTH
            _embedder = model
        return _embedder


def _load_reranker(device: str, dtype):
    from sentence_transformers import CrossEncoder

    return CrossEncoder(
        cfg.RERANK_MODEL,
        revision=cfg.RERANK_REVISION or None,
        device=device,
        max_length=cfg.RERANK_MAX_LENGTH,
        model_kwargs={"dtype": dtype},
    )


def get_reranker():
    global _reranker
    with _load_lock:
        if _reranker is None:
            import torch

            device = _device(cfg.RERANK_DEVICE)
            dtype = torch.float32 if device.startswith("cpu") else getattr(torch, cfg.RERANK_DTYPE)
            _reranker = _load_reranker(device, dtype)
        return _reranker


def _move_reranker_to_cpu():
    global _reranker, _reranker_on_cpu
    import torch

    with _load_lock:
        _reranker = None
        torch.cuda.empty_cache()
        _reranker = _load_reranker("cpu", torch.float32)
        _reranker_on_cpu = True
        return _reranker


def _retry_on_oom(run, batch_size: int):
    import torch

    while True:
        try:
            return run(batch_size)
        except torch.cuda.OutOfMemoryError:
            torch.cuda.empty_cache()
            if batch_size <= 1:
                raise
            batch_size = max(1, batch_size // 2)


def encode_texts(texts: list[str], batch_size: int | None = None):
    """Encode texts into normalized dense vectors."""
    embedder = get_embedder()

    def run(bs: int):
        return embedder.encode(
            texts,
            batch_size=bs,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )

    with _infer_lock:
        return _retry_on_oom(run, batch_size or cfg.EMBED_BATCH_SIZE)


def rerank_scores(question: str, passages: list[str]) -> list[float]:
    """Score (question, passage) pairs using CrossEncoder when RERANK_ENABLED is true."""
    if not passages:
        return []
    import torch

    pairs = [(question, p) for p in passages]

    def run(batch_size: int):
        return [float(s) for s in get_reranker().predict(pairs, batch_size=batch_size, show_progress_bar=False)]

    batch_size = min(cfg.RERANK_BATCH_SIZE, len(passages))
    with _infer_lock:
        try:
            return _retry_on_oom(run, batch_size)
        except torch.cuda.OutOfMemoryError:
            if not cfg.RERANK_CPU_ON_OOM or _reranker_on_cpu:
                raise
        _move_reranker_to_cpu()
        return run(batch_size)
