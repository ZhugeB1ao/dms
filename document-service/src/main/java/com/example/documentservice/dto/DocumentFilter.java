package com.example.documentservice.dto;

import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.format.annotation.DateTimeFormat;

import java.time.LocalDate;

/**
 * Tiêu chí tìm kiếm của GET /api/documents, kết hợp bằng AND; trường bỏ trống thì không lọc.
 * fromDate/toDate so với ngày ban hành, chưa có thì ngày đến, chưa có nữa thì ngày tạo.
 * Không truyền sort thì mới tạo trước (id); order mặc định desc, giá trị trống luôn xếp cuối.
 * awaitingMyApproval=true: chỉ văn bản đang chờ chính người gọi duyệt.
 */
public record DocumentFilter(
        DocumentDirection direction,
        DocumentStatus status,
        Long docTypeId,
        Long departmentId,
        Long urgencyId,
        Long confidentialityId,
        Long dossierId,
        @Size(max = 200) String keyword,
        @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
        @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
        Boolean overdueOnly,
        @Pattern(regexp = "createdAt|issueDate|docNumber|summary|dueAt") String sort,
        @Pattern(regexp = "asc|desc") String order,
        Boolean awaitingMyApproval
) {}
