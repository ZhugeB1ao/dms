package com.example.documentservice.dto;

import java.util.List;

public record InternalEmbedContextResponse(
        Long attachmentId,
        Long documentId,
        String fileName,
        String summary,
        String ocrText,
        Long departmentId,
        Long ownerId,
        List<Long> assigneeIds,
        String status,
        String direction,
        Long approverDepartmentId,
        List<Long> viewerDepartmentIds
) {}
