package com.example.documentservice.service.ocr;

/** Lỗi OCR tạm thời (mất kết nối storage/service ngoài) có thể thử lại qua queue. */
public class OcrTransientException extends RuntimeException {
    public OcrTransientException(String message) {
        super(message);
    }

    public OcrTransientException(String message, Throwable cause) {
        super(message, cause);
    }
}
