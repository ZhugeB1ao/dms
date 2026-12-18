"""Load prompt templates, fixed responses, and regex rule tables from app/text_assets/."""
import json
import re
from pathlib import Path

TEXTS_DIR = Path(__file__).parent / "text_assets"


def read_text(name: str) -> str:
    return (TEXTS_DIR / name).read_text(encoding="utf-8").strip("\n")


def read_json(name: str) -> dict:
    try:
        return json.loads(read_text(name))
    except ValueError as e:
        raise ValueError(f"{name}: invalid JSON ({e})") from e


def read_rules(name: str, value_key: str) -> list[tuple[re.Pattern, str]]:
    """Return compiled (regex, row[value_key]) pairs in file order."""
    rules: list[tuple[re.Pattern, str]] = []
    for number, line in enumerate((TEXTS_DIR / name).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        try:
            row = json.loads(line)
            rules.append((re.compile(row["pattern"], re.IGNORECASE if row.get("ignorecase") else 0), row[value_key]))
        except (ValueError, KeyError, TypeError, re.error) as e:
            raise ValueError(f"{name}:{number}: invalid rule ({type(e).__name__}: {e})") from e
    if not rules:
        raise ValueError(f"{name}: no rules found")
    return rules
