package com.example.documentservice.dto;

import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.time.LocalDate;

public record DocumentResponse(
        long id,
        DocumentDirection direction,
        String docNumber,
        long docTypeId,
        String summary,
        long urgencyId,
        long confidentialityId,
        long departmentId,
        long ownerId,
        Long dossierId,
        DocumentStatus status,
        Long currentApproverId,
        Long currentApproverDepartmentId,
        Integer approvalStep,
        LocalDate issueDate,
        boolean revoked,
        String incomingNumber,
        LocalDate receivedDate,
        String sender,
        Instant createdAt,
        Incoming incoming,
        @JsonInclude(JsonInclude.Include.NON_NULL) String ocrSnippet
) {
    /** Thông tin xử lý công văn đến đã đăng ký; null với văn bản khác. registeredBy là người đăng ký. */
    public record Incoming(String originalNumber, int registerNumber, int registerYear, Long sendingOrganizationId,
                           Instant dueAt, long registeredBy, Long assigneeId, Long assignedBy, String instructions,
                           String result, boolean overdue) {
        private static Incoming from(Document d) {
            if (d.getRegisterNumber() == null) return null;
            boolean overdue = d.getStatus() != DocumentStatus.COMPLETED && d.getDueAt().isBefore(Instant.now());
            return new Incoming(d.getOriginalNumber(), d.getRegisterNumber(), d.getRegisterYear(), d.getSenderOrganizationId(),
                    d.getDueAt(), d.getOwnerId(), d.getAssigneeId(), d.getAssignedBy(), d.getInstructions(),
                    d.getProcessingResult(), overdue);
        }
    }

    public static DocumentResponse from(Document d) {
        return from(d, null);
    }

    public static DocumentResponse from(Document d, String ocrSnippet) {
        return new DocumentResponse(d.getId(), d.getDirection(), d.getDocNumber(), d.getDocTypeId(), d.getSummary(),
                d.getUrgencyId(), d.getConfidentialityId(), d.getDepartmentId(), d.getOwnerId(), d.getDossierId(),
                d.getStatus(), d.getCurrentApproverId(), d.getCurrentApproverDepartmentId(), d.getApprovalStep(),
                d.getIssueDate(), d.isRevoked(),
                d.getIncomingNumber(), d.getReceivedDate(), d.getSender(), d.getCreatedAt(), Incoming.from(d),
                ocrSnippet);
    }
}
