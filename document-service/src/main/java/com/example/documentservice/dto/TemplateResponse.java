package com.example.documentservice.dto;

import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentTemplate;

import java.time.Instant;

public record TemplateResponse(
        Long id,
        String name,
        long docTypeId,
        DocumentDirection direction,
        String summary,
        long urgencyId,
        long confidentialityId,
        String fileName,
        Long fileSize,
        boolean active,
        Instant updatedAt
) {
    public static TemplateResponse from(DocumentTemplate t) {
        return new TemplateResponse(t.getId(), t.getName(), t.getDocTypeId(), t.getDirection(), t.getSummary(), t.getUrgencyId(),
                t.getConfidentialityId(), t.getFileName(), t.getFileSize(), t.isActive(), t.getUpdatedAt());
    }
}
