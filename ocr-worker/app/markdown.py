"""Markdown table helpers ported for PDF tables and optional HTML table output."""
import re
from html.parser import HTMLParser


def _cell(text) -> str:
    return " ".join((text or "").split()).replace("|", "/")


def md_table(rows) -> str:
    """Convert 2D cell rows into a Markdown table (first non-empty row is header)."""
    cleaned = [[_cell(c) for c in r] for r in rows if any(_cell(c) for c in r)]
    if not cleaned:
        return ""
    cols = max(len(r) for r in cleaned)
    lines = ["|" + "".join(f" {r[c] if c < len(r) else ''} |" for c in range(cols)) for r in cleaned]
    lines.insert(1, "|" + " --- |" * cols)
    return "\n".join(lines)


def _span(raw) -> int:
    try:
        return max(1, min(100, int(raw or 1)))
    except (TypeError, ValueError):
        return 1


class _HtmlTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self._row, self._cell = [], None, None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "tr":
            self._row = []
        elif tag in ("td", "th"):
            self._cell = {"text": [], "rs": _span(a.get("rowspan")), "cs": _span(a.get("colspan"))}
        elif tag == "br" and self._cell is not None:
            self._cell["text"].append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None and self._row is not None:
            self._row.append(self._cell)
            self._cell = None
        elif tag == "tr" and self._row is not None:
            self.rows.append(self._row)
            self._row = None

    def handle_data(self, data):
        if self._cell is not None:
            self._cell["text"].append(data)


def html_table_rows(html: str) -> list[list[str]]:
    """Expand an HTML <table> into a 2D grid, keeping merged cell text only in the origin cell."""
    parser = _HtmlTable()
    parser.feed(html)
    grid: dict[tuple[int, int], str] = {}
    for r, row in enumerate(parser.rows):
        c = 0
        for cell in row:
            while (r, c) in grid:
                c += 1
            text = "".join(cell["text"])
            for dr in range(cell["rs"]):
                for dc in range(cell["cs"]):
                    grid[(r + dr, c + dc)] = text if dr == dc == 0 else ""
            c += cell["cs"]
    if not grid:
        return []
    n_rows = max(r for r, _ in grid) + 1
    n_cols = max(c for _, c in grid) + 1
    return [[grid.get((r, c), "") for c in range(n_cols)] for r in range(n_rows)]


def html_to_markdown(text: str) -> str:
    """Convert <table> tags in text to Markdown tables and strip wrapping <div>/<img> tags."""
    text = re.sub(
        r"<table\b.*?</table>",
        lambda m: "\n" + md_table(html_table_rows(m.group(0))) + "\n",
        text,
        flags=re.S | re.I,
    )
    return re.sub(r"</?div\b[^>]*>|<img\b[^>]*>", "", text, flags=re.I)
