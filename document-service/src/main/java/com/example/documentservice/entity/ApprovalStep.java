package com.example.documentservice.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** Một cấp duyệt: documentId null là cấu hình của loại văn bản, khác null là bản chụp của văn bản đang duyệt. */
@Entity
@Table(name = "approval_steps")
@Getter
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
public class ApprovalStep {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "doc_type_id", nullable = false)
    private long docTypeId;

    @Column(name = "document_id")
    private Long documentId;

    @Column(name = "step_order", nullable = false)
    private int stepOrder;

    @Column(name = "approver_user_id")
    private Long approverUserId;

    @Column(name = "approver_department_id")
    private Long approverDepartmentId;
}
