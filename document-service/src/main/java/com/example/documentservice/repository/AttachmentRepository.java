package com.example.documentservice.repository;

import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.OcrStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface AttachmentRepository extends JpaRepository<Attachment, Long>, JpaSpecificationExecutor<Attachment> {
    List<Attachment> findByDocumentIdAndIsCurrentTrueOrderByIdDesc(Long documentId);

    List<Attachment> findByDocumentIdInAndIsCurrentTrueAndOcrStatusOrderByIdAsc(Collection<Long> documentIds, OcrStatus ocrStatus);

    List<Attachment> findByDocumentIdOrderByIdDesc(Long documentId);

    Optional<Attachment> findByIdAndDocumentId(Long id, Long documentId);

    List<Attachment> findByDocumentIdAndFileGroupIdOrderByVersionNoDesc(Long documentId, String fileGroupId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING,
                a.ocrError = NULL,
                a.ocrQueuedAt = :now,
                a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.documentId = :documentId
              AND (a.ocrStatus IS NULL
                   OR a.ocrStatus <> com.example.documentservice.entity.OcrStatus.PENDING
                   OR a.ocrQueuedAt IS NULL
                   OR COALESCE(a.ocrUpdatedAt, a.ocrQueuedAt) < :staleBefore)
            """)
    int claimForOcr(@Param("id") Long id,
                    @Param("documentId") Long documentId,
                    @Param("now") Instant now,
                    @Param("staleBefore") Instant staleBefore);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.isCurrent = TRUE
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
              AND a.ocrQueuedAt = :expectedQueuedAt
            """)
    int touchOcrUpdatedAt(@Param("id") Long id,
                          @Param("expectedQueuedAt") Instant expectedQueuedAt,
                          @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.isCurrent = TRUE
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
            """)
    int touchOcrUpdatedAtAnyPending(@Param("id") Long id, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.DONE,
                a.ocrText = :text,
                a.ocrError = NULL,
                a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.isCurrent = TRUE
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
              AND a.ocrQueuedAt = :expectedQueuedAt
            """)
    int markOcrDone(@Param("id") Long id,
                    @Param("expectedQueuedAt") Instant expectedQueuedAt,
                    @Param("text") String text,
                    @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.DONE,
                a.ocrText = :text,
                a.ocrError = NULL,
                a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.isCurrent = TRUE
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
            """)
    int markOcrDoneAnyPending(@Param("id") Long id,
                              @Param("text") String text,
                              @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.FAILED,
                a.ocrError = :error,
                a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
              AND a.ocrQueuedAt = :expectedQueuedAt
            """)
    int markOcrFailed(@Param("id") Long id,
                      @Param("expectedQueuedAt") Instant expectedQueuedAt,
                      @Param("error") String error,
                      @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.FAILED,
                a.ocrError = :error,
                a.ocrUpdatedAt = :now
            WHERE a.id = :id
              AND a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
            """)
    int markOcrFailedAnyPending(@Param("id") Long id,
                                @Param("error") String error,
                                @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Attachment a
            SET a.ocrStatus = com.example.documentservice.entity.OcrStatus.FAILED,
                a.ocrError = :error,
                a.ocrUpdatedAt = :now
            WHERE a.ocrStatus = com.example.documentservice.entity.OcrStatus.PENDING
              AND (a.ocrQueuedAt IS NULL OR COALESCE(a.ocrUpdatedAt, a.ocrQueuedAt) < :staleBefore)
            """)
    int markStalePendingFailed(@Param("staleBefore") Instant staleBefore,
                               @Param("error") String error,
                               @Param("now") Instant now);
}
