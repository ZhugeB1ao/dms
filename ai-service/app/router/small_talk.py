"""Fixed intent enum and canned replies for non-RAG router outcomes."""
from enum import StrEnum

from .. import config as cfg


class Intent(StrEnum):
    RAG = "rag"
    GREETING = "greeting"
    THANKS = "thanks"
    GOODBYE = "goodbye"
    CAPABILITY = "capability"
    META = "meta"
    BLOCKED = "blocked"
    OFF_TOPIC = "off_topic"
    CLARIFY = "clarify"


def reply_for(intent: Intent) -> str:
    return getattr(cfg, f"GUARD_REPLY_{intent.name}")
