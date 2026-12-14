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

/** Metadata của tệp đính kèm; nội dung nhị phân lưu trên MinIO. */
@Entity
@Table(name = "attachments")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Attachment {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "document_id", nullable = false)
    private Long documentId;

    @Column(name = "file_group_id", nullable = false, length = 36)
    private String fileGroupId;

    @Column(name = "file_name", nullable = false, length = 255)
    private String fileName;

    @Column(nullable = false, length = 100)
    private String bucket;

    @Column(name = "storage_key", nullable = false, unique = true, length = 500)
    private String storageKey;

    @Column(name = "mime_type", nullable = false, length = 100)
    private String mimeType;

    @Column(name = "file_size", nullable = false)
    private long fileSize;

    @Column(name = "version_no", nullable = false)
    @Builder.Default
    private int versionNo = 1;

    @Column(name = "is_current", nullable = false)
    @Builder.Default
    private boolean isCurrent = true;

    @Column(name = "uploaded_by", nullable = false)
    private Long uploadedBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();

    @Enumerated(EnumType.STRING)
    @Column(name = "ocr_status", length = 20)
    private OcrStatus ocrStatus;

    @Column(name = "ocr_text", columnDefinition = "TEXT")
    private String ocrText;

    /** ocr_text đã bỏ dấu, do DB tự tính (V10); chỉ để tìm kiếm. */
    @Column(name = "ocr_search", columnDefinition = "TEXT", insertable = false, updatable = false)
    private String ocrSearch;

    @Column(name = "ocr_error", length = 1000)
    private String ocrError;

    @Column(name = "ocr_updated_at")
    private Instant ocrUpdatedAt;

    @Column(name = "ocr_queued_at")
    private Instant ocrQueuedAt;
}
