package com.example.documentservice.entity;

import java.util.EnumSet;
import java.util.Set;

/**
 * Văn bản soạn thảo (SRS FR5.1): Bản thảo, Hoàn thành chờ công bố, Đã công bố; chỉ DRAFT được sửa/xóa.
 * Công văn đến đã đăng ký đi theo NEW, ASSIGNED, PROCESSING, COMPLETED.
 */
public enum DocumentStatus {
    DRAFT,
    PENDING_PUBLICATION,
    PUBLISHED,
    NEW,
    ASSIGNED,
    PROCESSING,
    COMPLETED;

    /** Các trạng thái xử lý công văn đến. */
    public static Set<DocumentStatus> incomingProcessing() {
        return EnumSet.of(NEW, ASSIGNED, PROCESSING, COMPLETED);
    }
}
