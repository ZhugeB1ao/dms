package com.example.documentservice.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.List;

/** Hộp "Chờ tôi duyệt": totalElements tính sau bộ lọc, pendingCount là tổng trước lọc (số trên nút ở màn danh sách). */
public record PendingApprovalsResponse(List<Item> content, int page, int size, long totalElements, int totalPages,
                                       long pendingCount) {
    @Schema(name = "PendingApproval")
    public record Item(@JsonUnwrapped DocumentResponse document, String submittedByName, Instant submittedAt) {}
}
