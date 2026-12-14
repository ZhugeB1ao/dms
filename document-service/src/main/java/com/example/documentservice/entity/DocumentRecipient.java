package com.example.documentservice.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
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
import java.time.LocalDate;

@Entity
@Table(name = "document_recipients")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DocumentRecipient {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "document_id", nullable = false)
    private long documentId;

    @Column(name = "department_id")
    private Long departmentId;

    @Column(name = "department_name", length = 255)
    private String departmentName;

    @Column(name = "organization_id")
    private Long organizationId;

    @Column(name = "organization_name", length = 255)
    private String organizationName;

    @Column(name = "send_method_id", nullable = false)
    private long sendMethodId;

    @Column(name = "send_method_name", nullable = false, length = 255)
    private String sendMethodName;

    @Enumerated(EnumType.STRING)
    @Column(name = "dispatch_status", nullable = false, length = 20)
    @Builder.Default
    private DispatchStatus dispatchStatus = DispatchStatus.PENDING;

    @Column(name = "sent_date")
    private LocalDate sentDate;

    @Column(name = "created_at", nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();
}
