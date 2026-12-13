"""Optional PaddleOCR-VL HTTP client when OCR_ENGINE=paddle_vl."""
import base64

import httpx

from app import config as cfg
from app.markdown import html_to_markdown


class OcrUnavailable(RuntimeError):
    """Raised when the external PaddleOCR-VL service is unavailable or unconfigured."""


class BadDocument(ValueError):
    """Raised when the external PaddleOCR-VL service rejects the document permanently."""


def parse(data: bytes, pdf: bool = False) -> str:
    """Send document bytes to PaddleOCR-VL layout-parsing endpoint and return Markdown text."""
    base_url = cfg.PADDLE_VL_BASE_URL.rstrip("/")
    if not base_url:
        raise OcrUnavailable("PADDLE_VL_BASE_URL is not configured")

    payload = {
        "file": base64.b64encode(data).decode("ascii"),
        "fileType": 0 if pdf else 1,
    }
    try:
        resp = httpx.post(
            f"{base_url}/layout-parsing",
            json=payload,
            timeout=cfg.PADDLE_VL_TIMEOUT_S,
        )
    except httpx.HTTPError as exc:
        raise OcrUnavailable(f"PaddleOCR-VL request failed: {exc}") from exc

    if resp.status_code in (400, 415, 422):
        raise BadDocument(f"PaddleOCR-VL rejected document (HTTP {resp.status_code})")
    if resp.status_code >= 300:
        raise OcrUnavailable(f"PaddleOCR-VL returned HTTP {resp.status_code}")

    body = resp.json()
    if body.get("errorCode", 0) != 0:
        raise BadDocument(body.get("errorMsg") or "PaddleOCR-VL rejected document")

    if "text" in body and isinstance(body["text"], str):
        return html_to_markdown(body["text"]).strip()

    pages = body.get("result", {}).get("layoutParsingResults", [])
    chunks = [
        html_to_markdown(item.get("markdown", {}).get("text", "")).strip()
        for item in pages
    ]
    return "\n\n".join(c for c in chunks if c)
