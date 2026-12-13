package com.example.documentservice.service.ocr;

import java.nio.file.Path;

public interface OcrEngine {
    /** Trích xuất văn bản thuần (hoặc Markdown) từ tệp ảnh hoặc PDF cục bộ. */
    String extractText(Path file, String mimeType);
}
