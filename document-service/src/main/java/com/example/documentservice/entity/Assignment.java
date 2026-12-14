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
import lombok.Setter;

import java.time.Instant;

/** Một lần giao xử lý công văn đến; giao lại thì bản cũ chuyển current = false, không xóa. */
@Entity
@Table(name = "assignments")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class Assignment {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "document_id", nullable = false)
    private long documentId;

    @Column(name = "assignee_id", nullable = false)
    private long assigneeId;

    @Column(nullable = false, length = 20)
    private String role;

    @Column(nullable = false, length = 1000)
    private String instruction;

    @Column(nullable = false)
    private Instant deadline;

    @Column(name = "assigned_by", nullable = false)
    private long assignedBy;

    @Column(name = "is_current", nullable = false)
    private boolean current;

    @Column(name = "created_at", insertable = false, updatable = false)
    private Instant createdAt;
}
