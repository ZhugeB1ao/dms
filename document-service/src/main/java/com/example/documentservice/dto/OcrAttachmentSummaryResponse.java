package com.example.documentservice.dto;

import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;

import java.time.Instant;

public record OcrAttachmentSummaryResponse(
        Long attachmentId,
        Long documentId,
        String documentSummary,
        DocumentDirection documentDirection,
        DocumentStatus documentStatus,
        String fileName,
        String mimeType,
        long fileSize,
        int versionNo,
        OcrStatus ocrStatus,
        String ocrError,
        boolean hasOcrText,
        Instant uploadedAt,
        Instant ocrUpdatedAt
) {
    public static OcrAttachmentSummaryResponse from(Attachment a, Document d) {
        return new OcrAttachmentSummaryResponse(
                a.getId(),
                a.getDocumentId(),
                d != null ? d.getSummary() : null,
                d != null ? d.getDirection() : null,
                d != null ? d.getStatus() : null,
                a.getFileName(),
                a.getMimeType(),
                a.getFileSize(),
                a.getVersionNo(),
                a.getOcrStatus(),
                a.getOcrError(),
                a.getOcrText() != null && !a.getOcrText().isBlank(),
                a.getCreatedAt(),
                a.getOcrUpdatedAt()
        );
    }
}
