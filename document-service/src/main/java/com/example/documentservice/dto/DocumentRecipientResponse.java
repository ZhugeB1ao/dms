package com.example.documentservice.dto;

import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.DocumentRecipient;

import java.time.Instant;
import java.time.LocalDate;

public record DocumentRecipientResponse(
        long id,
        long documentId,
        Long departmentId,
        String departmentName,
        Long organizationId,
        String organizationName,
        long sendMethodId,
        String sendMethodName,
        DispatchStatus dispatchStatus,
        LocalDate sentDate,
        Instant createdAt
) {
    public static DocumentRecipientResponse from(DocumentRecipient r) {
        return new DocumentRecipientResponse(
                r.getId(),
                r.getDocumentId(),
                r.getDepartmentId(),
                r.getDepartmentName(),
                r.getOrganizationId(),
                r.getOrganizationName(),
                r.getSendMethodId(),
                r.getSendMethodName(),
                r.getDispatchStatus(),
                r.getSentDate(),
                r.getCreatedAt()
        );
    }
}
