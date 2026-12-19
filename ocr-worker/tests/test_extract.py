import io

import cv2
import numpy as np
import pymupdf
import pytest
from PIL import Image

from app import config as cfg
from app import extract


@pytest.fixture(autouse=True)
def _force_tesseract_engine(monkeypatch):
    monkeypatch.setattr(cfg, "OCR_ENGINE", "tesseract")


def _build_digital_pdf_with_table() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((50, 60), "Official Dispatch Header", fontsize=14)

    # Draw a clean 2x2 ruled table below the header
    x0, x1, x2 = 50, 250, 450
    y0, y1, y2 = 100, 140, 180
    shape = page.new_shape()
    for y in (y0, y1, y2):
        shape.draw_line((x0, y), (x2, y))
    for x in (x0, x1, x2):
        shape.draw_line((x, y0), (x, y2))
    shape.finish(color=(0, 0, 0), width=1)
    shape.commit()

    page.insert_text((60, 125), "Code", fontsize=11)
    page.insert_text((260, 125), "Title", fontsize=11)
    page.insert_text((60, 165), "CV-01", fontsize=11)
    page.insert_text((260, 165), "Scholarship Notice", fontsize=11)
    return doc.tobytes()


def _build_png_with_text(text: str = "DOCUMENT 2026") -> bytes:
    img = np.full((260, 900), 255, dtype=np.uint8)
    cv2.putText(img, text, (40, 150), cv2.FONT_HERSHEY_SIMPLEX, 1.8, 0, 3, cv2.LINE_AA)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


def _build_scanned_pdf(png_bytes: bytes) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_image(pymupdf.Rect(30, 30, 565, 220), stream=png_bytes)
    return doc.tobytes()


def test_extract_digital_pdf_reads_markdown_table_without_ocr():
    pdf_bytes = _build_digital_pdf_with_table()

    result = extract.extract(pdf_bytes, "report.pdf")

    assert result.pages == 1
    assert result.ocr_pages == 0
    assert "Official Dispatch Header" in result.text
    assert "| Code | Title |" in result.text
    assert "| --- | --- |" in result.text
    assert "| CV-01 | Scholarship Notice |" in result.text


def test_extract_scanned_pdf_invokes_preprocess_and_tesseract(monkeypatch):
    png_bytes = _build_png_with_text("SCAN PAGE")
    pdf_bytes = _build_scanned_pdf(png_bytes)
    called = {"preprocess": 0, "ocr": 0}

    orig_preprocess = extract.preprocess.preprocess_image

    def spy_preprocess(image, source_dpi=None, target_dpi=300):
        called["preprocess"] += 1
        return orig_preprocess(image, source_dpi=source_dpi, target_dpi=target_dpi)

    def fake_ocr(image, lang=None, config=None):
        called["ocr"] += 1
        return "Van ban scan da OCR"

    monkeypatch.setattr(extract.preprocess, "preprocess_image", spy_preprocess)
    monkeypatch.setattr(extract.pytesseract, "image_to_string", fake_ocr)

    result = extract.extract(pdf_bytes, "scan.pdf")

    assert called["preprocess"] == 1
    assert called["ocr"] == 1
    assert result.pages == 1
    assert result.ocr_pages == 1
    assert "Van ban scan da OCR" in result.text


def test_extract_real_tesseract_recognizes_rendered_png():
    png_bytes = _build_png_with_text("HSU 2026 TEST")

    result = extract.extract(png_bytes, "notice.png", content_type="image/png")

    assert result.pages == 1
    assert result.ocr_pages == 1
    assert "HSU" in result.text
    assert "2026" in result.text


def test_extract_permanent_errors_raise_expected_exceptions(monkeypatch):
    with pytest.raises(extract.UnsupportedFormat):
        extract.extract(b"PK\x03\x04", "document.docx")

    with pytest.raises(extract.UnreadableFile):
        extract.extract(b"not a valid pdf at all", "broken.pdf")

    # Encrypted PDF
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 50), "secret")
    encrypted_bytes = doc.tobytes(
        encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="user"
    )
    with pytest.raises(extract.UnreadableFile):
        extract.extract(encrypted_bytes, "locked.pdf")

    # Exceeds OCR_MAX_PAGES
    big = pymupdf.open()
    for _ in range(3):
        big.new_page().insert_text((50, 50), "page")
    monkeypatch.setattr(cfg, "OCR_MAX_PAGES", 2)
    with pytest.raises(extract.UnreadableFile):
        extract.extract(big.tobytes(), "too-many.pdf")


def test_extract_caps_oversized_pdf_page_rasterization(monkeypatch):
    doc = pymupdf.open()
    page = doc.new_page(width=3000, height=3000)
    png_bytes = _build_png_with_text("LARGE PAGE")
    page.insert_image(pymupdf.Rect(50, 50, 500, 200), stream=png_bytes)

    seen_shapes = []
    monkeypatch.setattr(
        extract.preprocess,
        "preprocess_image",
        lambda image, source_dpi=None, target_dpi=300: (seen_shapes.append(image.shape[:2]) or image),
    )
    monkeypatch.setattr(extract.pytesseract, "image_to_string", lambda *_a, **_kw: "Oversized OK")

    result = extract.extract(doc.tobytes(), "oversized.pdf")

    assert len(seen_shapes) == 1
    assert max(seen_shapes[0]) <= 4000
    assert result.text == "Oversized OK"


def test_extract_file_reads_txt_and_rejects_bad_encoding():
    assert extract.extract_file("Điều 1\r\nĐiều 2".encode("utf-16"), "a.TXT").text == "Điều 1\nĐiều 2"
    with pytest.raises(extract.UnreadableFile):
        extract.extract_file(b"\xff\x00\xfa", "a.txt")


def test_extract_file_reads_docx_paragraphs_and_tables():
    doc = extract.Document()
    doc.add_paragraph("Quy định nghỉ phép")
    table = doc.add_table(rows=1, cols=2)
    table.cell(0, 0).text, table.cell(0, 1).text = "Loại", "12 ngày"
    buffer = io.BytesIO()
    doc.save(buffer)

    text = extract.extract_file(buffer.getvalue(), "a.docx").text

    assert text.startswith("Quy định nghỉ phép")
    assert "12 ngày" in text and "|" in text


def _qr_png(text: str) -> bytes:
    code = cv2.QRCodeEncoder.create().encode(text)
    code = cv2.resize(code, None, fx=8, fy=8, interpolation=cv2.INTER_NEAREST)
    code = cv2.copyMakeBorder(code, 24, 24, 24, 24, cv2.BORDER_CONSTANT, value=255)
    return cv2.imencode(".png", code)[1].tobytes()


@pytest.mark.parametrize("rotation", [0, 90])
def test_pdf_pictures_are_cropped_and_qr_content_is_added_to_the_text(rotation):
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((50, 60), "Official dispatch with one QR code and one picture", fontsize=12)
    page.insert_image(pymupdf.Rect(50, 100, 200, 250), stream=_qr_png("https://example.gov.vn/12-QD"))
    black = cv2.imencode(".png", np.zeros((100, 200), dtype=np.uint8))[1].tobytes()
    page.insert_image(pymupdf.Rect(250, 500, 450, 600), stream=black)
    page.set_rotation(rotation)

    result = extract.extract(doc.tobytes(), "a.pdf")

    assert "[QR] https://example.gov.vn/12-QD" in result.text
    assert [p.page for p in result.pictures] == [1, 1]
    crop = cv2.imdecode(np.frombuffer(result.pictures[1].png, np.uint8), cv2.IMREAD_GRAYSCALE)
    assert crop.mean() < 10, "the crop must be the black picture, also on a rotated page"


def test_a_full_page_scan_is_not_a_picture():
    doc = pymupdf.open()
    page = doc.new_page(width=300, height=300)
    page.insert_image(page.rect, stream=_qr_png("SCAN-QR"))

    result = extract.extract(doc.tobytes(), "scan.pdf")

    assert result.pictures == []
    assert "[QR] SCAN-QR" in result.text


def test_qr_is_read_from_an_image_file_and_from_a_picture_inside_docx():
    png = _qr_png("Công văn số 12/QĐ")
    assert "[QR] Công văn số 12/QĐ" in extract.extract(png, "qr.png").text

    document = extract.Document()
    document.add_picture(io.BytesIO(png))
    buffer = io.BytesIO()
    document.save(buffer)
    assert "[QR] Công văn số 12/QĐ" in extract.extract_file(buffer.getvalue(), "a.docx").text
