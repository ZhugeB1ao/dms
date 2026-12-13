package com.example.documentservice.service.ocr;

/** Lỗi OCR không thể khắc phục khi thử lại (tệp hỏng, vượt giới hạn, sai định dạng). */
public class OcrPermanentException extends RuntimeException {
    public OcrPermanentException(String message) {
        super(message);
    }

    public OcrPermanentException(String message, Throwable cause) {
        super(message, cause);
    }
}
