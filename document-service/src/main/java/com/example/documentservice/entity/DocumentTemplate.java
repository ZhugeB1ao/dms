package com.example.documentservice.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

/** Mẫu văn bản; các cột tệp cùng null khi mẫu không có tệp. */
@Entity
@Table(name = "document_templates")
@Getter
@Setter
public class DocumentTemplate {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 255)
    private String name;

    @Column(name = "doc_type_id", nullable = false)
    private long docTypeId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private DocumentDirection direction;

    @Column(nullable = false, length = 2000)
    private String summary;

    @Column(name = "urgency_id", nullable = false)
    private long urgencyId;

    @Column(name = "confidentiality_id", nullable = false)
    private long confidentialityId;

    @Column(name = "file_name", length = 255)
    private String fileName;

    @Column(length = 100)
    private String bucket;

    @Column(name = "storage_key", length = 500)
    private String storageKey;

    @Column(name = "mime_type", length = 100)
    private String mimeType;

    @Column(name = "file_size")
    private Long fileSize;

    @Column(nullable = false)
    private boolean active = true;

    @Column(name = "created_by", nullable = false, updatable = false)
    private long createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();
}
