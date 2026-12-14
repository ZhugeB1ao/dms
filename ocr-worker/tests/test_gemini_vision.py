import base64
import io

import cv2
import httpx
import numpy as np
import pymupdf
from PIL import Image

from app import config as cfg
from app import extract, gemini_vision


def _qr_with_text_png(qr_text: str) -> bytes:
    code = cv2.QRCodeEncoder.create().encode(qr_text)
    code = cv2.resize(code, None, fx=6, fy=6, interpolation=cv2.INTER_NEAREST)
    canvas = np.full((max(360, code.shape[0] + 60), 700), 255, dtype=np.uint8)
    cv2.putText(canvas, "HSU LOGO TEXT", (30, 80), cv2.FONT_HERSHEY_SIMPLEX, 1.2, 0, 3, cv2.LINE_AA)
    canvas[120 : 120 + code.shape[0], 30 : 30 + code.shape[1]] = code
    ok, buf = cv2.imencode(".png", canvas)
    assert ok
    return buf.tobytes()


def test_parse_document_image_calls_gemini_rest_and_downscales(monkeypatch):
    seen = {}

    def fake_post(url, *, headers, json, timeout):
        seen["url"] = url
        seen["headers"] = headers
        seen["json"] = json
        seen["timeout"] = timeout
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": "[Logo]: Biểu trưng Đại học Hoa Sen\nNội dung chính\x00"}
                            ]
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(cfg, "GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(cfg, "GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setattr(cfg, "GEMINI_MAX_DIM", 100)
    monkeypatch.setattr(gemini_vision.httpx, "post", fake_post)

    # 300x150 image should be downscaled to max 100px before upload
    big = Image.new("RGB", (300, 150), (255, 255, 255))
    buf = io.BytesIO()
    big.save(buf, format="PNG")

    out = gemini_vision.parse_document_image(buf.getvalue(), context_label="Trang 1")

    assert out == "[Logo]: Biểu trưng Đại học Hoa Sen\nNội dung chính"
    assert seen["url"] == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    assert seen["headers"]["x-goog-api-key"] == "test-key"
    assert seen["json"]["generationConfig"]["temperature"] == 0
    assert seen["json"]["systemInstruction"]["parts"][0]["text"]
    inline = seen["json"]["contents"][0]["parts"][1]["inlineData"]
    assert inline["mimeType"] == "image/png"
    uploaded = Image.open(io.BytesIO(base64.b64decode(inline["data"])))
    assert max(uploaded.size) <= 100


def test_extract_image_with_gemini_keeps_deterministic_qr(monkeypatch):
    png = _qr_with_text_png("https://hsu.edu.vn/qr-check")
    monkeypatch.setattr(cfg, "OCR_ENGINE", "gemini")
    monkeypatch.setattr(
        gemini_vision,
        "parse_document_image",
        lambda _data, *, context_label="": "[Hình ảnh]: Biểu trưng HSU\n[Chữ trong ảnh]: HSU LOGO TEXT",
    )

    res = extract.extract(png, "logo-qr.png", content_type="image/png")

    assert "[Hình ảnh]: Biểu trưng HSU" in res.text
    assert "[Chữ trong ảnh]: HSU LOGO TEXT" in res.text
    assert "[QR] https://hsu.edu.vn/qr-check" in res.text


def test_extract_hybrid_pdf_with_gemini_tags_pages_and_embedded_pictures(monkeypatch):
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text((50, 60), "Cong van so 99/2026 ve kiem thu he thong.", fontsize=12)
    # Non-trivial embedded picture (> 64px)
    chart = np.full((120, 200, 3), 200, dtype=np.uint8)
    chart[20:100, 40:80] = (235, 99, 37)
    chart_png = cv2.imencode(".png", chart)[1].tobytes()
    p1.insert_image(pymupdf.Rect(50, 100, 250, 220), stream=chart_png)

    qr = cv2.QRCodeEncoder.create().encode("https://hsu.edu.vn/hybrid-pdf")
    qr = cv2.resize(qr, None, fx=6, fy=6, interpolation=cv2.INTER_NEAREST)
    qr = cv2.copyMakeBorder(qr, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=255)
    p1.insert_image(pymupdf.Rect(300, 100, 440, 240), stream=cv2.imencode(".png", qr)[1].tobytes())

    p2 = doc.new_page(width=595, height=842)
    scan_img = np.full((400, 300, 3), 255, dtype=np.uint8)
    p2.insert_image(p2.rect, stream=cv2.imencode(".png", scan_img)[1].tobytes())

    monkeypatch.setattr(cfg, "OCR_ENGINE", "gemini")
    monkeypatch.setattr(cfg, "GEMINI_MAX_PICTURES", 10)
    monkeypatch.setattr(
        gemini_vision,
        "describe_embedded_picture",
        lambda _png, *, index, page: (
            f"[Ảnh {index} - Trang {page} | Mã QR]: Mã QR"
            if index == 2
            else f"[Ảnh {index} - Trang {page} | Biểu đồ]: Biểu đồ cột\n[Chữ trong ảnh {index} - Trang {page}]: Doanh thu 2026"
        ),
    )
    monkeypatch.setattr(
        gemini_vision,
        "parse_document_image",
        lambda _data, *, context_label="": "Noi dung ban scan trang 2\n[Con dấu]: ĐÃ XÁC THỰC",
    )

    res = extract.extract(doc.tobytes(), "hybrid.pdf")

    assert res.pages == 2
    assert res.ocr_pages == 1
    assert len(res.pictures) == 2
    assert "[Trang 1 - Văn bản số]" in res.text
    assert "Cong van so 99/2026" in res.text
    assert "[Ảnh 1 - Trang 1 | Biểu đồ]: Biểu đồ cột" in res.text
    assert "[Chữ trong ảnh 1 - Trang 1]: Doanh thu 2026" in res.text
    assert "[QR] https://hsu.edu.vn/hybrid-pdf" in res.text
    assert "[Trang 2 - Bản scan]" in res.text
    assert "[Con dấu]: ĐÃ XÁC THỰC" in res.text


def test_extract_falls_back_to_tesseract_when_gemini_unavailable(monkeypatch):
    img = np.full((160, 420), 255, dtype=np.uint8)
    cv2.putText(img, "FALLBACK", (20, 100), cv2.FONT_HERSHEY_SIMPLEX, 1.5, 0, 3, cv2.LINE_AA)
    png = cv2.imencode(".png", img)[1].tobytes()

    monkeypatch.setattr(cfg, "OCR_ENGINE", "gemini")
    monkeypatch.setattr(cfg, "GEMINI_API_KEY", "")
    monkeypatch.setattr(extract.pytesseract, "image_to_string", lambda *_a, **_kw: "TESSERACT OK")

    res = extract.extract(png, "fallback.png", content_type="image/png")

    assert res.text == "TESSERACT OK"

    # Also verify HTTP 429 triggers fallback on scanned PDF
    doc = pymupdf.open()
    p = doc.new_page(width=300, height=300)
    p.insert_image(p.rect, stream=png)
    monkeypatch.setattr(cfg, "GEMINI_API_KEY", "k")
    monkeypatch.setattr(
        gemini_vision.httpx,
        "post",
        lambda *_a, **_kw: httpx.Response(429, text="rate limited"),
    )

    pdf_res = extract.extract(doc.tobytes(), "rate-limit.pdf")
    assert pdf_res.text == "TESSERACT OK"
