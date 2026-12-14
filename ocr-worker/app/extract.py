"""Hybrid PDF and image text extraction with PyMuPDF, OpenCV preprocessing, and Tesseract/PaddleVL."""
import codecs
import io
import logging
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
import pymupdf
import pytesseract
from docx import Document
from docx.oxml.ns import qn
from docx.table import Table, _Cell
from docx.text.paragraph import Paragraph
from PIL import Image, ImageOps, ImageSequence

from app import config as cfg
from app import gemini_vision, markdown, paddle_vl, preprocess

logger = logging.getLogger(__name__)

QR_DPI = 200
MIN_PICTURE_PX = 64  # smaller embedded images are bullets, rules and icons
MAX_PICTURES = 50
MAX_PICTURE_BYTES = 10 * 1024 * 1024  # document-service rejects larger ones

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}
PDF_MIMES = {"application/pdf", "application/x-pdf"}
IMAGE_MIMES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/tiff",
    "image/x-tiff",
    "image/bmp",
    "image/x-ms-bmp",
}


class UnsupportedFormat(ValueError):
    """Raised when the attachment is not a supported PDF or image format."""


class UnreadableFile(ValueError):
    """Raised when the attachment is corrupt, encrypted, empty, or exceeds OCR_MAX_PAGES."""


@dataclass
class Picture:
    page: int
    png: bytes


@dataclass
class Result:
    text: str
    pages: int
    ocr_pages: int
    pictures: list[Picture] = field(default_factory=list)


def _detect_kind(filename: str, content_type: str) -> str:
    ext = Path(filename or "").suffix.lower()
    mime = (content_type or "").split(";")[0].strip().lower()
    if ext == ".pdf":
        return "pdf"
    if ext in IMAGE_EXTS:
        return "image"
    if ext:
        raise UnsupportedFormat(f"Unsupported file extension: {ext}")
    if mime in PDF_MIMES:
        return "pdf"
    if mime in IMAGE_MIMES:
        return "image"
    raise UnsupportedFormat(f"Unsupported format (filename={filename!r}, content_type={content_type!r})")


def _alnum_len(text: str) -> int:
    return sum(1 for ch in text if ch.isalnum())


def _visible_chars(text: str) -> int:
    return sum(1 for ch in text if not ch.isspace())


def _image_cover(page: pymupdf.Page) -> float:
    page_rect = page.rect
    page_area = abs(page_rect.width * page_rect.height)
    if page_area <= 0:
        return 0.0
    covered = 0.0
    for info in page.get_image_info(xrefs=False):
        bbox = info.get("bbox")
        if not bbox:
            continue
        clipped = pymupdf.Rect(bbox) & page_rect
        if not clipped.is_empty:
            covered += clipped.get_area()
    return min(1.0, covered / page_area)


def _qr_lines(gray: np.ndarray) -> str:
    """One "[QR] content" line per QR code. The content is untrusted text: store it, never open it."""
    try:
        found, texts, _, _ = cv2.QRCodeDetectorAruco().detectAndDecodeMulti(gray)
    except cv2.error as exc:
        logger.warning("QR detection failed: %s", exc)
        return ""
    if not found:
        return ""
    return "\n".join(f"[QR] {text}" for text in dict.fromkeys(texts) if text).replace("\x00", "")


def _page_qr(page: pymupdf.Page) -> str:
    # Rendered, so codes drawn as vectors are found too.
    zoom = min(QR_DPI / 72.0, 4000.0 / max(page.rect.width, page.rect.height, 1.0))
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csGRAY, alpha=False)
    return _qr_lines(np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width))


def _image_qr(data: bytes) -> str:
    try:
        with Image.open(io.BytesIO(data)) as pil_img:
            found = [
                _qr_lines(np.array(ImageOps.exif_transpose(frame).convert("L")))
                for frame in ImageSequence.Iterator(pil_img)
            ]
    except Exception as exc:
        logger.warning("QR detection skipped, image not readable: %s", exc)
        return ""
    return "\n".join(lines for lines in found if lines)


def _pdf_pictures(doc: pymupdf.Document) -> list[Picture]:
    """Crop every picture placed on a page. A scan covering the page is the page itself, not a picture."""
    pictures: list[Picture] = []
    seen: set = set()
    for number, page in enumerate(doc, start=1):
        page_area = abs(page.rect.get_area())
        for info in page.get_image_info(xrefs=True):
            if len(pictures) >= MAX_PICTURES:
                return pictures
            if min(info["width"], info["height"]) < MIN_PICTURE_PX:
                continue
            # The bbox ignores page rotation, rendering does not.
            box = (pymupdf.Rect(info["bbox"]) * page.rotation_matrix) & page.rect
            if box.is_empty or box.get_area() >= cfg.OCR_SCAN_IMAGE_COVER * page_area:
                continue
            key = info["xref"] or (number, tuple(box))  # a logo repeated on each page is kept once
            if key in seen:
                continue
            seen.add(key)
            try:
                zoom = min(300 / 72.0, max(1.0, max(info["width"], info["height"]) / max(box.width, box.height)))
                png = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=box, alpha=False).tobytes("png")
            except Exception as exc:  # one broken picture must not lose the text
                logger.warning("Skipping a picture on page %s: %s", number, exc)
                continue
            if len(png) <= MAX_PICTURE_BYTES:
                pictures.append(Picture(page=number, png=png))
    return pictures


def _extract_digital_page(page: pymupdf.Page, raw_text: str) -> str:
    table_finder = page.find_tables()
    tables = list(table_finder.tables) if table_finder else []
    if not tables:
        return raw_text

    table_entries: list[tuple[pymupdf.Rect, str]] = []
    for table in tables:
        md = markdown.md_table(table.extract())
        if md:
            table_entries.append((pymupdf.Rect(table.bbox), md))
    if not table_entries:
        return raw_text

    items: list[tuple[float, float, str]] = [
        (rect.y0, rect.x0, md) for rect, md in table_entries
    ]
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        kept_lines: list[str] = []
        for line in block.get("lines", []):
            lx0, ly0, lx1, ly1 = line["bbox"]
            center = pymupdf.Point((lx0 + lx1) / 2.0, (ly0 + ly1) / 2.0)
            if any(rect.contains(center) for rect, _ in table_entries):
                continue
            line_text = "".join(span.get("text", "") for span in line.get("spans", []))
            if line_text.strip():
                kept_lines.append(line_text.rstrip())
        if kept_lines:
            bx0, by0 = block["bbox"][:2]
            items.append((by0, bx0, "\n".join(kept_lines)))

    items.sort(key=lambda item: (round(item[0], 1), item[1]))
    merged = "\n\n".join(text for _, _, text in items)

    raw_alnum = _alnum_len(raw_text)
    if raw_alnum > 0 and _alnum_len(merged) < 0.98 * raw_alnum:
        return raw_text
    return merged


def _ocr_array(image: np.ndarray, source_dpi: int | float | None = None) -> str:
    if cfg.OCR_PREPROCESS:
        prepared = preprocess.preprocess_image(image, source_dpi=source_dpi, target_dpi=cfg.OCR_DPI)
    else:
        prepared = preprocess.to_grayscale(image)
    return pytesseract.image_to_string(
        prepared,
        lang=cfg.OCR_TESSERACT_LANG,
        config=f"--psm {cfg.OCR_TESSERACT_PSM}",
    )


def _pil_to_cv(pil_img: Image.Image) -> np.ndarray:
    img = ImageOps.exif_transpose(pil_img)
    if img.mode == "RGBA":
        return cv2.cvtColor(np.array(img), cv2.COLOR_RGBA2BGRA)
    if img.mode == "L":
        return np.array(img)
    return cv2.cvtColor(np.array(img.convert("RGB")), cv2.COLOR_RGB2BGR)


def _image_dpi(data: bytes) -> float | None:
    try:
        with Image.open(io.BytesIO(data)) as pil_img:
            dpi = pil_img.info.get("dpi")
            if isinstance(dpi, (tuple, list)) and dpi and dpi[0] > 0:
                return float(dpi[0])
    except Exception:
        pass
    return None


def _pil_frame_png(pil_img: Image.Image) -> bytes:
    buf = io.BytesIO()
    ImageOps.exif_transpose(pil_img).convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


def _gemini_or_tesseract_image(frame_bytes: bytes, cv_img: np.ndarray, *, source_dpi: int | float | None = None, context_label: str = "") -> str:
    if cfg.OCR_ENGINE == "gemini":
        try:
            return gemini_vision.parse_document_image(frame_bytes, context_label=context_label)
        except gemini_vision.VisionUnavailable as exc:
            logger.warning("Gemini Vision unavailable (%s); falling back to Tesseract", exc)
    return _ocr_array(cv_img, source_dpi=source_dpi)


def _extract_image(data: bytes) -> Result:
    if not data:
        raise UnreadableFile("Empty image file")

    if cfg.OCR_ENGINE == "paddle_vl":
        text = paddle_vl.parse(data, pdf=False).replace("\x00", "").strip()
        return Result(text=text, pages=1, ocr_pages=1)

    source_dpi = _image_dpi(data)
    arr = np.frombuffer(data, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)

    if decoded is not None:
        # Check if multi-frame TIFF via Pillow when decoding succeeded or TIFF magic bytes exist
        if data[:4] in (b"II*\x00", b"MM\x00*"):
            try:
                with Image.open(io.BytesIO(data)) as pil_img:
                    n_frames = getattr(pil_img, "n_frames", 1)
                    if n_frames > 1:
                        if n_frames > cfg.OCR_MAX_PAGES:
                            raise UnreadableFile(
                                f"Image has {n_frames} frames, exceeding OCR_MAX_PAGES={cfg.OCR_MAX_PAGES}"
                            )
                        texts = [
                            _gemini_or_tesseract_image(
                                _pil_frame_png(frame),
                                _pil_to_cv(frame),
                                source_dpi=source_dpi,
                                context_label=f"Trang {idx}",
                            )
                            for idx, frame in enumerate(ImageSequence.Iterator(pil_img), start=1)
                        ]
                        joined = "\n\n".join(t.replace("\x00", "").strip() for t in texts if t.strip())
                        return Result(text=joined, pages=n_frames, ocr_pages=n_frames)
            except UnreadableFile:
                raise
            except Exception:
                pass
        text = _gemini_or_tesseract_image(data, decoded, source_dpi=source_dpi).replace("\x00", "").strip()
        return Result(text=text, pages=1, ocr_pages=1)

    try:
        with Image.open(io.BytesIO(data)) as pil_img:
            n_frames = getattr(pil_img, "n_frames", 1)
            if n_frames > cfg.OCR_MAX_PAGES:
                raise UnreadableFile(
                    f"Image has {n_frames} frames, exceeding OCR_MAX_PAGES={cfg.OCR_MAX_PAGES}"
                )
            texts = [
                _gemini_or_tesseract_image(
                    _pil_frame_png(frame),
                    _pil_to_cv(frame),
                    source_dpi=source_dpi,
                    context_label=f"Trang {idx}" if n_frames > 1 else "",
                )
                for idx, frame in enumerate(ImageSequence.Iterator(pil_img), start=1)
            ]
            joined = "\n\n".join(t.replace("\x00", "").strip() for t in texts if t.strip())
            return Result(text=joined, pages=n_frames, ocr_pages=n_frames)
    except UnreadableFile:
        raise
    except Exception as exc:
        raise UnreadableFile(f"Unable to decode image: {exc}") from exc


def _extract_pdf(data: bytes) -> Result:
    if not data:
        raise UnreadableFile("Empty PDF file")

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise UnreadableFile(f"Invalid or corrupted PDF: {exc}") from exc

    try:
        if doc.needs_pass:
            raise UnreadableFile("Encrypted PDF requires a password")

        page_count = doc.page_count
        if page_count == 0:
            raise UnreadableFile("PDF has 0 pages")
        if page_count > cfg.OCR_MAX_PAGES:
            raise UnreadableFile(
                f"PDF has {page_count} pages, exceeding OCR_MAX_PAGES={cfg.OCR_MAX_PAGES}"
            )

        pictures = _pdf_pictures(doc)
        pictures_by_page: dict[int, list[tuple[int, Picture]]] = {}
        for idx, pic in enumerate(pictures, start=1):
            pictures_by_page.setdefault(pic.page, []).append((idx, pic))

        remaining_vision_pics = max(0, cfg.GEMINI_MAX_PICTURES)
        page_texts: list[str] = []
        ocr_pages = 0
        for page_no, page in enumerate(doc, start=1):
            raw_text = page.get_text("text") or ""
            is_scan = (
                _visible_chars(raw_text) < cfg.OCR_MIN_VISIBLE_CHARS
                or _image_cover(page) >= cfg.OCR_SCAN_IMAGE_COVER
            )
            page_parts: list[str] = []
            if is_scan:
                ocr_pages += 1
                max_pt = max(float(page.rect.width), float(page.rect.height), 1.0)
                target_dpi = min(200, cfg.OCR_DPI) if cfg.OCR_ENGINE == "gemini" else cfg.OCR_DPI
                zoom = min(target_dpi / 72.0, 4000.0 / max_pt)
                effective_dpi = max(1, round(zoom * 72))
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                page_text: str | None = None
                if cfg.OCR_ENGINE == "paddle_vl":
                    page_text = paddle_vl.parse(pix.tobytes("png"), pdf=False)
                elif cfg.OCR_ENGINE == "gemini":
                    try:
                        page_text = gemini_vision.parse_document_image(
                            pix.tobytes("png"), context_label=f"Trang {page_no}/{page_count}"
                        )
                    except gemini_vision.VisionUnavailable as exc:
                        logger.warning(
                            "Gemini Vision unavailable on PDF page %s (%s); falling back to Tesseract",
                            page_no,
                            exc,
                        )
                if page_text is None:
                    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
                        pix.height, pix.width, pix.n
                    )
                    if pix.n == 3:
                        img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
                    page_text = _ocr_array(img, source_dpi=effective_dpi)
                page_text = page_text.replace("\x00", "").strip()
                if cfg.OCR_ENGINE == "gemini" and page_count > 1 and page_text and not page_text.startswith(f"[Trang {page_no}"):
                    page_text = f"[Trang {page_no} - Bản scan]\n{page_text}"
                if page_text:
                    page_parts.append(page_text)
            else:
                page_text = _extract_digital_page(page, raw_text).replace("\x00", "").strip()
                if page_text:
                    if cfg.OCR_ENGINE == "gemini" and page_count > 1:
                        page_text = f"[Trang {page_no} - Văn bản số]\n{page_text}"
                    page_parts.append(page_text)
                if cfg.OCR_ENGINE == "gemini":
                    for pic_idx, pic in pictures_by_page.get(page_no, ()):
                        if remaining_vision_pics > 0:
                            remaining_vision_pics -= 1
                            try:
                                page_parts.append(
                                    gemini_vision.describe_embedded_picture(
                                        pic.png, index=pic_idx, page=page_no
                                    )
                                )
                                continue
                            except gemini_vision.VisionUnavailable as exc:
                                logger.warning(
                                    "Gemini Vision unavailable for picture %s on page %s (%s)",
                                    pic_idx,
                                    page_no,
                                    exc,
                                )
                        page_parts.append(f"[Ảnh {pic_idx} - Trang {page_no}]")

            qr_text = _page_qr(page)
            if qr_text:
                page_parts.append(qr_text)
            cleaned = "\n\n".join(p for p in page_parts if p)
            if cleaned:
                page_texts.append(cleaned)

        return Result(
            text="\n\n".join(page_texts), pages=page_count, ocr_pages=ocr_pages, pictures=pictures
        )
    finally:
        doc.close()


def _extract_txt(data: bytes) -> str:
    utf16 = data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE))
    try:
        return data.decode("utf-16" if utf16 else "utf-8-sig").replace("\r\n", "\n")
    except UnicodeDecodeError as exc:
        raise UnreadableFile("TXT must be UTF-8 or UTF-16") from exc


def _docx_rows(table: Table) -> list[list[str]]:
    rows = []
    for tr in table._tbl.tr_lst:
        row = []
        for tc in tr.tc_lst:
            cell = _Cell(tc, table)
            nested = [c for t in cell.tables for r in _docx_rows(t) for c in r]
            # A horizontally merged cell is padded with blanks so columns stay aligned.
            row += [" ".join([p.text for p in cell.paragraphs] + nested)] + [""] * (tc.grid_span - 1)
        rows.append(row)
    return rows


def _extract_docx(data: bytes) -> str:
    try:
        doc = Document(io.BytesIO(data))
    except Exception as exc:
        raise UnreadableFile(f"Cannot read DOCX: {exc}") from exc
    parts = []
    for child in doc.element.body.iterchildren():
        if child.tag == qn("w:p"):
            parts.append(Paragraph(child, doc).text)
        elif child.tag == qn("w:tbl"):
            parts.append(markdown.md_table(_docx_rows(Table(child, doc))))
    img_idx = 0
    for part in doc.part.package.iter_parts():
        if part.content_type.startswith("image/"):
            img_idx += 1
            if cfg.OCR_ENGINE == "gemini" and img_idx <= cfg.GEMINI_MAX_PICTURES:
                try:
                    parts.append(
                        gemini_vision.describe_embedded_picture(part.blob, index=img_idx, page=1)
                    )
                except gemini_vision.VisionUnavailable as exc:
                    logger.warning("Gemini Vision unavailable for DOCX picture %s (%s)", img_idx, exc)
                    parts.append(f"[Ảnh {img_idx} - Trang 1]")
            parts.append(_image_qr(part.blob))
    return "\n".join(p for p in parts if p)


def extract_file(data: bytes, filename: str = "", content_type: str = "") -> Result:
    """file-service uploads also include TXT and DOCX; everything else goes through extract()."""
    reader = {".txt": _extract_txt, ".docx": _extract_docx}.get(Path(filename or "").suffix.lower())
    if reader is None:
        return extract(data, filename, content_type=content_type)
    return Result(text=reader(data).replace("\x00", "").strip(), pages=1, ocr_pages=0)


def extract(data: bytes, filename: str = "", content_type: str = "") -> Result:
    """Extract text from PDF or image bytes using hybrid digital extraction and OCR."""
    kind = _detect_kind(filename, content_type)
    if kind == "pdf":
        return _extract_pdf(data)
    result = _extract_image(data)
    result.text = "\n".join(p for p in (result.text, _image_qr(data)) if p)
    return result
