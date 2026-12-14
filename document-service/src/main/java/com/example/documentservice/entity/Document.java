package com.example.documentservice.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;
import java.time.LocalDate;

/** Một bảng cho công văn đến, đi, nội bộ; 3 cột công văn đến để null khi direction != INCOMING. */
@Entity
@Table(name = "documents")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Document {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private DocumentDirection direction;

    @Column(name = "doc_number", length = 100)
    private String docNumber;

    @Column(name = "doc_type_id", nullable = false)
    private Long docTypeId;

    @Column(nullable = false, length = 2000)
    private String summary;

    @Column(name = "urgency_id", nullable = false)
    private Long urgencyId;

    @Column(name = "confidentiality_id", nullable = false)
    private Long confidentialityId;

    @Column(name = "department_id", nullable = false)
    private Long departmentId;

    @Column(name = "owner_id", nullable = false)
    private Long ownerId;

    @Column(name = "dossier_id")
    private Long dossierId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    @Builder.Default
    private DocumentStatus status = DocumentStatus.DRAFT;

    /** Khi PENDING_PUBLICATION: có giá trị là đang chờ người này duyệt, null là đã duyệt và chờ công bố. */
    @Column(name = "current_approver_id")
    private Long currentApproverId;

    /** Cấp duyệt đang chờ khi đi theo cấu hình nhiều cấp; null nếu không. */
    @Column(name = "approval_step")
    private Integer approvalStep;

    /** Cấp hiện tại là "Manager của đơn vị" thì có giá trị, còn currentApproverId null. */
    @Column(name = "current_approver_department_id")
    private Long currentApproverDepartmentId;

    @Column(name = "issue_date")
    private LocalDate issueDate;

    @Column(name = "is_revoked", nullable = false)
    private boolean isRevoked;

    @Column(name = "incoming_number", length = 100)
    private String incomingNumber;

    @Column(name = "received_date")
    private LocalDate receivedDate;

    @Column(length = 255)
    private String sender;

    // Các cột dưới chỉ có ở công văn đến đã đăng ký (registerNumber khác null)
    @Column(name = "original_number", length = 100)
    private String originalNumber;

    @Column(name = "register_year")
    private Integer registerYear;

    @Column(name = "register_number")
    private Integer registerNumber;

    @Column(name = "sender_organization_id")
    private Long senderOrganizationId;

    @Column(name = "due_at")
    private Instant dueAt;

    @Column(name = "assignee_id")
    private Long assigneeId;

    @Column(name = "assigned_by")
    private Long assignedBy;

    @Column(length = 1000)
    private String instructions;

    @Column(name = "processing_result", length = 1000)
    private String processingResult;

    @Column(name = "created_at", nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();

    @Column(name = "deleted_at")
    private Instant deletedAt;
}
