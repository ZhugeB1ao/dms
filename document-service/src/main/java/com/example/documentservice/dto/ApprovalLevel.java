package com.example.documentservice.dto;

/** Một cấp duyệt: đúng một trong hai — userId (người cụ thể) hoặc departmentId (bất kỳ Manager nào của đơn vị). */
public record ApprovalLevel(Long userId, Long departmentId) {}
