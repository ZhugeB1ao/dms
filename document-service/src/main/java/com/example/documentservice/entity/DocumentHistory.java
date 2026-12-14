package com.example.documentservice.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;

/** Chỉ thêm, không sửa/xóa. fromStatus null khi tạo mới. */
@Entity
@Table(name = "document_history")
@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DocumentHistory {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "document_id", nullable = false)
    private Long documentId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private HistoryAction action;

    @Enumerated(EnumType.STRING)
    @Column(name = "from_status", length = 30)
    private DocumentStatus fromStatus;

    @Enumerated(EnumType.STRING)
    @Column(name = "to_status", nullable = false, length = 30)
    private DocumentStatus toStatus;

    @Column(name = "actor_id", nullable = false)
    private Long actorId;

    /** Cấp duyệt (v1.0 một cấp = 1); null với thao tác ngoài quy trình duyệt. */
    @Column(name = "step_order")
    private Integer stepOrder;

    /** Ý kiến khi trình/duyệt, hoặc lý do từ chối/thu hồi. */
    @Column(length = 1000)
    private String comment;

    /** Số hiệu tại thời điểm ghi; dòng REVOKE giữ số cũ vừa bị gỡ khỏi văn bản. */
    @Column(name = "doc_number_snapshot", length = 100)
    private String docNumberSnapshot;

    @Column(name = "created_at", nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();
}
