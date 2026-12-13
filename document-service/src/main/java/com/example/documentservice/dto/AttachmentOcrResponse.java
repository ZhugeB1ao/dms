package com.example.documentservice.dto;

import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.OcrStatus;

import java.time.Instant;

public record AttachmentOcrResponse(
        Long attachmentId,
        Long documentId,
        String fileName,
        String mimeType,
        long fileSize,
        OcrStatus ocrStatus,
        String ocrText,
        String ocrError,
        Instant ocrUpdatedAt,
        Instant ocrQueuedAt
) {
    public static AttachmentOcrResponse from(Attachment a) {
        return new AttachmentOcrResponse(
                a.getId(),
                a.getDocumentId(),
                a.getFileName(),
                a.getMimeType(),
                a.getFileSize(),
                a.getOcrStatus(),
                a.getOcrText(),
                a.getOcrError(),
                a.getOcrUpdatedAt(),
                a.getOcrQueuedAt()
        );
    }
}
