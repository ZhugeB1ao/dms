"""Centralized configuration for HSU DMS AI Service."""
import os
from dotenv import load_dotenv

from . import texts

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(BASE_DIR, ".env"), override=False)


def _env(name: str, default, cast=str):
    raw = os.environ.get(name, "").strip()
    return cast(raw) if raw else default


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in ("1", "true", "yes", "on")


# ---- Models & Reranker ----
EMBED_MODEL = _env("EMBED_MODEL", "BAAI/bge-m3")
EMBED_REVISION = _env("EMBED_REVISION", "5617a9f61b028005a4858fdac845db406aefb181")
RERANK_ENABLED = _env_bool("RERANK_ENABLED", False)
RERANK_MODEL = _env("RERANK_MODEL", "Horizon-Labs/multilingual-reranker-base")
RERANK_REVISION = _env("RERANK_REVISION", "7330f6d0b3f560af0c2b9a63820ea299a45fd91b")
RERANK_DTYPE = "float16"
USE_FP16 = True
EMBED_DEVICE = _env("EMBED_DEVICE", "") or None
RERANK_DEVICE = _env("RERANK_DEVICE", "") or None
RERANK_CPU_ON_OOM = False
EMBED_BATCH_SIZE = 16
EMBED_MAX_LENGTH = 768
RERANK_BATCH_SIZE = 16
RERANK_MAX_LENGTH = 512
WARMUP_WAIT_S = _env("WARMUP_WAIT_S", 900.0, float)

# ---- Qdrant ----
QDRANT_URL = _env("QDRANT_URL", "http://localhost:6333")
QDRANT_COLLECTION = _env("QDRANT_COLLECTION", "dms_documents")
QDRANT_INITIAL_COLLECTION = _env("QDRANT_INITIAL_COLLECTION", "dms_documents_v1")
DENSE_VECTOR_NAME = "dense"
BM25_VECTOR_NAME = "bm25"
EMBED_DIM = _env("EMBED_DIM", 1024, int)
HNSW_M = 32
HNSW_EF_CONSTRUCT = 200
HNSW_EF = 64
INDEXING_THRESHOLD = 1
UPSERT_BATCH_SIZE = 64

# Mandatory Qdrant payload fields & ACL schema
FIELD_DOCUMENT_ID = "document_id"
FIELD_ATTACHMENT_ID = "attachment_id"
FIELD_FILE_ID = "file_id"  # file-service ids, kept apart from document_id so they never collide
FIELD_FILE_NAME = "file_name"
FIELD_SUMMARY = "summary"
FIELD_DEPARTMENT_ID = "department_id"
FIELD_OWNER_ID = "owner_id"
FIELD_ASSIGNEE_IDS = "assignee_ids"
FIELD_APPROVER_DEPARTMENT_ID = "approver_department_id"
FIELD_VIEWER_DEPARTMENT_IDS = "viewer_department_ids"  # recipient departments of a published document
FIELD_STATUS = "status"
FIELD_DIRECTION = "direction"
FIELD_TEXT = "text"
FIELD_PARAGRAPH_INDEX = "paragraph_index"
STATUS_PUBLISHED = "PUBLISHED"
VISIBLE_NON_DRAFT_STATUSES = ("PENDING_PUBLICATION", "PUBLISHED")
INCOMING_STATUSES = ("NEW", "ASSIGNED", "PROCESSING", "COMPLETED")

# ---- Retrieval & Rerank ----
TOP_K_RETRIEVAL = _env("TOP_K_RETRIEVAL", 10, int)
TOP_K_RERANK = _env("TOP_K_RERANK", 5, int)
HYBRID_LEG_VECTORS = {"dense": DENSE_VECTOR_NAME, "bm25": BM25_VECTOR_NAME}
HYBRID_LEGS = ("dense", "bm25")
RERANK_MIN_SCORE = _env("RERANK_MIN_SCORE", 0.2, float)

# ---- BM25 ----
BM25_TOKENIZERS = ("syllable", "syllable_bigram")
BM25_TOKENIZER = "syllable_bigram"
BM25_K1 = 1.2
BM25_B = 0.75
BM25_AVG_LEN = 370.13

# ---- Guard & Fixed Answers ----
GUARD_MAX_QUESTION_CHARS = 1000
GUARD_CANARY = _env("GUARD_CANARY", "")

_ANSWERS = texts.read_json("answers.json")


def _answer(key: str) -> str:
    return _ANSWERS[key].replace("{ABOUT}", _ANSWERS["ABOUT"])


NO_RESULT_ANSWER = _answer("NO_RESULT_ANSWER")
GUARD_REFUSAL_ANSWER = _answer("GUARD_REFUSAL_ANSWER")
GUARD_REPLY_GREETING = _answer("GUARD_REPLY_GREETING")
GUARD_REPLY_CAPABILITY = _answer("GUARD_REPLY_CAPABILITY")
GUARD_REPLY_META = _answer("GUARD_REPLY_META")
GUARD_REPLY_THANKS = _answer("GUARD_REPLY_THANKS")
GUARD_REPLY_GOODBYE = _answer("GUARD_REPLY_GOODBYE")
OFF_TOPIC_ANSWER = _answer("OFF_TOPIC_ANSWER")
CLARIFY_ANSWER_TOPIC = _answer("CLARIFY_ANSWER_TOPIC")
CLARIFY_ANSWER_TIME = _answer("CLARIFY_ANSWER_TIME")

# ---- Router LLM (Gemini REST, optional fail-open to RAG) ----
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip() or None
ROUTER_MODEL = (os.environ.get("GEMINI_MODEL") or "").strip().removeprefix("gemini/")
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent"
ROUTER_TIMEOUT_S = _env("ROUTER_TIMEOUT_S", 10.0, float)
ROUTER_MAX_RETRIES = _env("ROUTER_MAX_RETRIES", 1, int)
ROUTER_RPM = _env("ROUTER_RPM", 15, int)
ROUTER_MIN_CONFIDENCE = _env("ROUTER_MIN_CONFIDENCE", 0.5, float)
ROUTER_BLOCK_CONFIDENCE = _env("ROUTER_BLOCK_CONFIDENCE", 0.7, float)
ROUTER_OFFTOPIC_CONFIDENCE = _env("ROUTER_OFFTOPIC_CONFIDENCE", 0.8, float)
ROUTER_CLARIFY_CONFIDENCE = _env("ROUTER_CLARIFY_CONFIDENCE", 0.7, float)
ROUTER_HISTORY_TURNS = _env("ROUTER_HISTORY_TURNS", 3, int)
ROUTER_MAX_TOKENS = 512
ROUTER_REASONING_EFFORT = _env("ROUTER_REASONING_EFFORT", "low")
ROUTER_QUERY_MAX_CHARS = 300
ROUTER_HISTORY_MSG_CHARS = 1500
ROUTER_CACHE_SIZE = 512
ROUTER_CACHE_TTL_S = 3600

# ---- Session (pure Python LRU OrderedDict in memory) ----
SESSION_STORE = _env("SESSION_STORE", "memory").lower()
if SESSION_STORE != "memory":
    raise ValueError(f"SESSION_STORE must be 'memory', got '{SESSION_STORE}'")
SESSION_TTL_S = _env("SESSION_TTL_S", 1800, int)
SESSION_MAX_SESSIONS = _env("SESSION_MAX_SESSIONS", 200, int)
SESSION_MAX_TURNS = _env("SESSION_MAX_TURNS", 6, int)
SESSION_MAX_HISTORY_TOKENS = _env("SESSION_MAX_HISTORY_TOKENS", 1500, int)
SESSION_CHARS_PER_TOKEN = 2.0
SESSION_MESSAGE_MAX_CHARS = 1500

# ---- Groq LLM ----
GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "").strip() or None
GROQ_QWEN_MODEL = os.environ.get("GROQ_QWEN_MODEL", "").strip() or None
GROQ_REASONING_EFFORT = "none"
GROQ_MAX_TOKENS = 1024
GROQ_TEMPERATURE = 0.0
GROQ_TIMEOUT = 60.0
GROQ_CONNECT_TIMEOUT = 2.0
GROQ_CONNECT_RETRIES = 3
GROQ_KEEPALIVE_S = 120.0
GROQ_RPM = 30
GROQ_TPM = 8000
GROQ_CHARS_PER_TOKEN = 2.5
GROQ_MAX_RETRIES = 5
GROQ_MAX_WAIT_S = _env("GROQ_MAX_WAIT_S", 60.0, float)  # longest wait for a rate-limit slot
GROQ_BACKOFF_BASE = 2.0
GROQ_BACKOFF_MAX = 60.0
GROQ_CACHE_DIR = os.environ.get("GROQ_CACHE_DIR", os.path.join(BASE_DIR, ".groq_cache"))

# ---- Query Rewrite ----
QUERY_REWRITE_MAX_CHARS = 300
QUERY_REWRITE_TIMEOUT_S = _env("QUERY_REWRITE_TIMEOUT_S", 6.0, float)

# ---- Voice STT & TTS (ElevenLabs + Groq Whisper / Google Translate TTS fallback) ----
STT_PROVIDER = _env("STT_PROVIDER", "elevenlabs").lower()
STT_MODEL = _env("STT_MODEL", _env("GROQ_STT_MODEL", "whisper-large-v3"))
STT_LANGUAGE = _env("STT_LANGUAGE", "vi")
STT_VAD_ENERGY_THRESHOLD_DB = _env("STT_VAD_ENERGY_THRESHOLD_DB", -38.0, float)

TTS_PROVIDER = _env("TTS_PROVIDER", "elevenlabs").lower()
TTS_VOICE = _env("TTS_VOICE", "pNInz6obpgDQGcFmaJgB")
TTS_RATE = _env("TTS_RATE", "+0%")

ELEVENLABS_API_KEY = _env("ELEVENLABS_API_KEY", "")
ELEVENLABS_STT_MODEL = _env("ELEVENLABS_STT_MODEL", "scribe_v2")
ELEVENLABS_TTS_MODEL = _env("ELEVENLABS_TTS_MODEL", "eleven_flash_v2_5")
ELEVENLABS_VOICE_ID = _env("ELEVENLABS_VOICE_ID", "pNInz6obpgDQGcFmaJgB")
MAX_AUDIO_BYTES = _env("MAX_AUDIO_BYTES", 5 * 1024 * 1024, int)

# ---- Gateway Security & Internal Service Integration ----
GATEWAY_SHARED_SECRET = _env("GATEWAY_SHARED_SECRET", "")
INTERNAL_TOKEN = _env("INTERNAL_TOKEN", "")
DOCUMENT_SERVICE_URL = _env("DOCUMENT_SERVICE_URL", "http://localhost:8085").rstrip("/")
# Blank = do not index file-service documents.
FILE_SERVICE_URL = _env("FILE_SERVICE_URL", "").rstrip("/")
RABBITMQ_URL = _env("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/")
