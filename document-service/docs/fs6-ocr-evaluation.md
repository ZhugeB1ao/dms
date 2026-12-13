# FS-6 OCR Engine Selection & Evaluation Guide

## 1. Selected Architecture (Dual-Engine)

1. **Default engine (`app.ocr.engine=tesseract`) — PDFBox 3.0.4 + Tesseract OCR (`vie+eng`)**
   - Packaged directly into the `document-service` runtime image (`tesseract-ocr`, `tesseract-ocr-vie`, `tesseract-ocr-eng`).
   - Runs locally inside the container on CPU with zero external API keys or network cost.
   - Digital PDFs with embedded text (`>= 25` non-whitespace characters per page) are extracted directly via Apache PDFBox `PDFTextStripper` without spawning Tesseract; scanned PDF pages are rendered at `300 DPI` grayscale and passed to `tesseract ... stdout -l vie+eng --psm 6` (max `50` pages, `120s` timeout per page).
   - Consumes jobs asynchronously from RabbitMQ (`document-service.ocr.jobs`, quorum queue with prefetch `1`, single worker concurrency, DLQ `document-service.ocr.jobs.dead`).

2. **Optional high-accuracy VLM engine (`app.ocr.engine=paddle-vl`) — Ported from `rag-graduation-thesis`**
   - Talks to an OpenAI-compatible vision endpoint (`app.ocr.paddle-vl.base-url`, default `PaddleOCR-VL-1.5` on `:8118/v1`) and converts HTML `<table>` layouts to Markdown via `MarkdownTableConverter`.
   - Useful for complex multi-column scans or tables when GPU/vLLM is available.

## 2. Vietnamese Sample Corpus

Five Vietnamese regulatory/dispatch PDF samples available locally for evaluation:
1. `/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs/Quy chế tuyển sinh đại học năm 2026.pdf`
2. `/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs/Quy chế quản lý công nghệ thông tin.pdf`
3. `/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs/Quy chế đào tạo trình độ đại học 2025.pdf`
4. `/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs/Quy định sử dụng thư viện.pdf`
5. `/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs/Thông báo số 83-TB-ĐTĐH về việc nộp chứng chỉ quốc tế tiếng Anh để xét miễn các học phần Kỹ năng giao tiếp đối với sinh viên Khóa 2025.pdf`

Additional generated official correspondence sample:
- `/Users/gbao/Code/University/SoftwareDevelopment/demos/demo-export-excel-pdf/output/bao_cao_cong_van.pdf`

## 3. Running the Benchmark (Normal + Low-Quality Degraded Scan)

Run with host `tesseract` + `poppler` (`brew install tesseract tesseract-lang poppler`):

```bash
python3 document-service/scripts/benchmark-ocr.py \
  --input "/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs" \
  --max-files 5 \
  --dpi 300 \
  --degraded
```

Or run inside the built `document-service` container (which bundles `tesseract-ocr-vie` and `tesseract-ocr-eng`).

## 4. Environment Execution Status

During FS-6 implementation, `OcrEngineTest` verified PDFBox embedded text extraction, scanned-page fallback, corrupted PDF rejection (`OcrPermanentException`), HTML-table-to-Markdown conversion, and Paddle-VL HTTP error mapping (`200` / `503` / `400`). Live CLI execution of `benchmark-ocr.py` against the 5 sample PDFs was deferred because host `tesseract` / `pdftoppm` binaries were not installed and Docker Desktop daemon was not running at verification time. Run the command above once Docker/Tesseract is available to record host-specific character similarity and latency numbers.
