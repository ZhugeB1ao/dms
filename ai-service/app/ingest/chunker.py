"""Clean OCR text and split documents into structural chunks (Chapter -> Article -> Clause -> Item)."""
import re
from dataclasses import dataclass
from typing import Optional

from .. import texts

MAX_CHARS = 1500
TARGET_CHARS = 1200
MIN_CHARS = 150

_ARTICLE = re.compile(r"^[\s|!*#~_:.,;'\"‘’“”`]*(?:Đ|D|P|B|E)\S{0,3}u\s*(\d{1,3})\s*([.:,;])\s*(.*)$", re.I)
_CHAPTER = re.compile(r"^[\s#*]*Ch\S{1,4}ng\s+([IVXLC1lJ]{1,6})\b[.\s]*(.*)$", re.I)
_PAGE_REF = re.compile(r"\s\d{1,3}\s*$")
_REPEAT = re.compile(r"(\b\w+(?:\s+\w+){0,2}?)(?:\s+\1\b){7,}", re.I)
_APPENDIX = re.compile(r"^[\s|#*]*PH[UỤ]\s*L[UỤỰ]C\b(.*)$", re.I)
_RECIPIENTS = re.compile(r"^\s*N[oơ]i\s+nh[aậ]n\b", re.I)
_CLAUSE = re.compile(r"^\s*\d{1,2}\s*[.)]\s+\S")
_ITEM = re.compile(r"^\s*(?:[a-zđ]\)|[-•+–]\s)\s*\S")
_PAGE_NUM = re.compile(r"^\s*[|\[(]?\s*(?:Trang\s*[|:]?\s*)?\d{1,3}(?:\s*/\s*\d{1,3})?\s*[|\])]?\s*$", re.I)
_RUNNING_HEADER = re.compile(r"\bM[aãàáạ]\s*(?:hi[eêéệ]u|t[aàá]i\s*li[eêéệ]u)\b\s*:", re.I)
_TOC_LINE = re.compile(r"\.{5,}|…{3,}")
_TOC_PAGE = re.compile(r"(?:\.{3,}|…+)\s*\d{1,3}\s*$")
_APPENDIX_NUMBER = re.compile(r"^\s*(?:[IVXLC]{1,6}|\d{1,2})\b[\s.:–-]*")
_SKIP_APPENDIX = texts.read_rules("appendix_skip.jsonl", "reason")


def _heading(s: str) -> Optional[tuple[int, str]]:
    m = _ARTICLE.match(s)
    if not m:
        return None
    title = re.split(r"\s*\|", m.group(3))[0].strip()
    if m.group(2) in ",;" and (not title[:1].isupper() or re.match(r"(?:Điều|Khoản|Điểm)\b", title)):
        return None
    return int(m.group(1)), title


def _chapter(s: str) -> Optional[re.Match]:
    m = _CHAPTER.match(s)
    return None if m and _PAGE_REF.search(s) else m


def _unpipe(s: str) -> Optional[str]:
    for cell in s.split("|"):
        c = cell.strip()
        if _heading(c) or _chapter(c):
            return c
    return None


def _is_skipped_appendix(lines: list[str], j: int) -> bool:
    s = lines[j]
    rest = _APPENDIX_NUMBER.sub("", _APPENDIX.match(s).group(1), count=1).strip()
    if len(s) > 200 or (len(rest) >= 6 and rest.endswith((".", ";", ","))):
        return False
    title = rest.split("(")[0].strip()
    if len(title) < 6 and j + 1 < len(lines):
        title = lines[j + 1].lstrip("|#* ").split("(")[0].strip()
    return any(pattern.search(title) for pattern, _ in _SKIP_APPENDIX)


@dataclass
class Chunk:
    text: str
    article: Optional[str] = None
    chapter: Optional[str] = None


def clean_lines(text: str) -> list[str]:
    out: list[str] = []
    for raw in text.replace("\u0000", "").splitlines():
        s = raw.strip()
        if not s:
            continue
        s = _REPEAT.sub(r"\1", s)
        if "|" in s:
            s = _unpipe(s) or s
        toc = _TOC_LINE.search(s)
        if toc and _APPENDIX.match(s) and not _TOC_PAGE.search(s):
            s, toc = s[: toc.start()].rstrip(), None
        if _PAGE_NUM.match(s) or _RUNNING_HEADER.search(s) or toc:
            continue
        letters = sum(c.isalpha() for c in s)
        digits = sum(c.isdigit() for c in s)
        is_table_row = s.startswith("|") and s.endswith("|") and s.count("|") >= 3 and any(c.isalnum() for c in s)
        if not is_table_row and len(s) >= 4 and letters / len(s) < 0.5 and digits / len(s) < 0.3:
            continue
        if len(s) <= 2:
            continue
        out.append(s)
    return out


def _join_units(lines: list[str]) -> list[str]:
    units: list[str] = []
    for s in lines:
        starts_new = _CLAUSE.match(s) or _ITEM.match(s) or "|" in s
        prev_table = bool(units) and "|" in units[-1]
        if units and not starts_new and not prev_table:
            units[-1] += " " + s
        else:
            units.append(s)
    return units


def _split_long(units: list[str], limit: int) -> list[str]:
    parts: list[str] = []
    cur = ""
    for u in units:
        pieces = [u] if len(u) <= limit else re.split(r"(?<=[.;])\s+", u)
        for p in pieces:
            if cur and len(cur) + 1 + len(p) > limit:
                parts.append(cur)
                cur = p
            else:
                cur = f"{cur}\n{p}" if cur else p
    if cur:
        parts.append(cur)
    return parts


def _pack(units: list[str], limit: int) -> list[str]:
    groups: list[list[str]] = []
    for u in units:
        if _CLAUSE.match(u) or not groups:
            groups.append([u])
        else:
            groups[-1].append(u)
    chunks: list[str] = []
    cur = ""
    for g in groups:
        body = "\n".join(g)
        if len(body) > limit:
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.extend(_split_long(g, limit))
        elif cur and len(cur) + 1 + len(body) > limit:
            chunks.append(cur)
            cur = body
        else:
            cur = f"{cur}\n{body}" if cur else body
    if cur:
        chunks.append(cur)
    return chunks


def _find_sections(lines: list[str]) -> list[tuple[int, int, str]]:
    heads = [(i, *h) for i, s in enumerate(lines) if (h := _heading(s))]
    best: list[tuple[int, int, int]] = []
    for j, (pos, n, _) in enumerate(heads):
        cand = (1, pos, -1)
        for k in range(j):
            if heads[k][1] < n:
                cand = max(cand, (best[k][0] + 1 - (j - k - 1), best[k][1], k))
        best.append(cand)
    if not best:
        return []
    j = max(range(len(heads)), key=lambda idx: (best[idx][0], best[idx][1], heads[idx][0]))
    chain = []
    while j >= 0:
        chain.append(heads[j])
        j = best[j][2]
    return chain[::-1]


def _chapter_label(m: re.Match) -> str:
    num = m.group(1).upper().translate(str.maketrans("J1L", "III"))
    title = m.group(2).strip()
    return f"Chương {num}" + (f" {title}" if title else "")


def chunk_document(text: str, source: str) -> list[Chunk]:
    lines = clean_lines(text)
    if not lines:
        return []
    sections = _find_sections(lines)
    if len(sections) < 3:
        return _chunk_unstructured(lines, source)

    chunks: list[Chunk] = []
    chapter: Optional[str] = None
    for s in lines[max(0, sections[0][0] - 5) : sections[0][0]]:
        mc = _chapter(s)
        if mc:
            chapter = _chapter_label(mc)
    starts = [i for i, _, _ in sections] + [len(lines)]
    for k, (i, n, title) in enumerate(sections):
        section_chapter = chapter
        body_lines = []
        skipping = False
        skip_appendix = False
        for j in range(i + 1, starts[k + 1]):
            s = lines[j]
            mc = _chapter(s)
            if mc:
                chapter = _chapter_label(mc)
                continue
            if _RECIPIENTS.match(s):
                skipping = True
            if _APPENDIX.match(s):
                skipping = False
                skip_appendix = _is_skipped_appendix(lines, j)
            if not skipping and not skip_appendix:
                body_lines.append(s)
        article = f"Điều {n}" + (f". {title}" if title else "")
        prefix = f"[{source}" + (f" – {section_chapter}" if section_chapter else "") + f" – {article}]"
        units = _join_units(body_lines)
        body = "\n".join(units)
        if not body.strip() and not title:
            continue
        pieces = [body] if len(prefix) + len(body) <= MAX_CHARS else _pack(units, TARGET_CHARS)
        for p in pieces or [body]:
            chunks.append(Chunk(f"{prefix}\n{p}".strip(), article=article, chapter=section_chapter))
    return _merge_tiny(chunks)


def _chunk_unstructured(lines: list[str], source: str) -> list[Chunk]:
    for i, s in enumerate(lines):
        if _RECIPIENTS.match(s):
            lines = lines[:i]
            break
    units = _join_units(lines)
    prefix = f"[{source}]"
    return _merge_tiny([Chunk(f"{prefix}\n{p}") for p in _pack(units, TARGET_CHARS)])


def _merge_tiny(chunks: list[Chunk]) -> list[Chunk]:
    out: list[Chunk] = []
    for c in chunks:
        if out and len(out[-1].text) < MIN_CHARS:
            prev = out.pop()
            c = Chunk(f"{prev.text}\n{c.text}", article=prev.article, chapter=prev.chapter)
        out.append(c)
    if len(out) > 1 and len(out[-1].text) < MIN_CHARS:
        last = out.pop()
        out[-1].text += f"\n{last.text}"
    return out
