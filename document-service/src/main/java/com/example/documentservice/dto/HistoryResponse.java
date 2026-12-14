package com.example.documentservice.dto;

import com.example.documentservice.entity.Assignment;
import com.example.documentservice.entity.DocumentHistory;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.HistoryAction;

import java.time.Instant;

/** assigneeId và dueAt chỉ có ở dòng ASSIGN. */
public record HistoryResponse(long id, HistoryAction action, DocumentStatus fromStatus, DocumentStatus toStatus,
                              Integer stepOrder, long actorId, String comment, String docNumberSnapshot, Instant createdAt,
                              Long assigneeId, Instant dueAt) {
    public static HistoryResponse from(DocumentHistory h, Assignment assignment) {
        return new HistoryResponse(h.getId(), h.getAction(), h.getFromStatus(), h.getToStatus(),
                h.getStepOrder(), h.getActorId(), h.getComment(), h.getDocNumberSnapshot(), h.getCreatedAt(),
                assignment == null ? null : assignment.getAssigneeId(), assignment == null ? null : assignment.getDeadline());
    }
}
