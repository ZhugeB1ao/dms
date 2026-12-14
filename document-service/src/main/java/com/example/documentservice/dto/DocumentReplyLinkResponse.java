package com.example.documentservice.dto;

import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentLink;
import com.example.documentservice.entity.DocumentLinkType;
import com.example.documentservice.entity.DocumentStatus;

import java.time.Instant;

public record DocumentReplyLinkResponse(
        long id,
        long sourceDocumentId,
        long targetDocumentId,
        DocumentLinkType linkType,
        Instant createdAt,
        RelatedDocument relatedDocument
) {
    public record RelatedDocument(
            long id,
            DocumentDirection direction,
            String summary,
            String documentNumber,
            String originalNumber,
            DocumentStatus status
    ) {
        public static RelatedDocument from(Document doc) {
            return new RelatedDocument(
                    doc.getId(),
                    doc.getDirection(),
                    doc.getSummary(),
                    doc.getDocNumber(),
                    doc.getOriginalNumber(),
                    doc.getStatus()
            );
        }
    }

    public static DocumentReplyLinkResponse from(DocumentLink link, Document related) {
        return new DocumentReplyLinkResponse(
                link.getId(),
                link.getSourceDocumentId(),
                link.getTargetDocumentId(),
                link.getLinkType(),
                link.getCreatedAt(),
                RelatedDocument.from(related)
        );
    }
}
