package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.messaging.OcrJobMessage;
import com.example.documentservice.messaging.OcrJobRecovery;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.ObjectStorage;
import com.example.documentservice.service.OcrProcessingService;
import com.example.documentservice.service.ocr.OcrEngine;
import com.example.documentservice.service.ocr.OcrPermanentException;
import com.example.documentservice.service.ocr.OcrTransientException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@SpringBootTest
class OcrMessagingTest {
    @Autowired AttachmentRepository attachments;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired OcrProcessingService processingService;
    @Autowired OcrProperties ocrProperties;
    @Autowired TransactionTemplate tx;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean ObjectStorage storage;
    @MockitoBean OcrEngine ocrEngine;
    @MockitoBean CatalogClient catalog;

    private Document doc;

    @BeforeEach
    void reset() {
        jdbc.update("delete from attachments");
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");
        doc = documents.save(Document.builder()
                .direction(DocumentDirection.INCOMING)
                .docTypeId(1L)
                .summary("Incoming dispatch")
                .urgencyId(2L)
                .confidentialityId(3L)
                .departmentId(1L)
                .ownerId(10L)
                .status(DocumentStatus.DRAFT)
                .build());
    }

    private Attachment pendingScan(long sizeBytes, Instant queuedAt) {
        return attachments.saveAndFlush(Attachment.builder()
                .documentId(doc.getId())
                .fileGroupId(UUID.randomUUID().toString())
                .fileName("scan.pdf")
                .bucket("attachments")
                .storageKey("documents/" + doc.getId() + "/g/v1/" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(sizeBytes)
                .versionNo(1)
                .isCurrent(true)
                .uploadedBy(10L)
                .ocrStatus(OcrStatus.PENDING)
                .ocrQueuedAt(queuedAt)
                .ocrUpdatedAt(queuedAt)
                .build());
    }

    @Test
    void processJob_successTransitionsPendingToDoneWithoutModifyingStorage() {
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = pendingScan(128L, queuedAt);

        when(storage.get("attachments", att.getStorageKey()))
                .thenReturn(new ByteArrayInputStream("%PDF-1.4\nscan".getBytes(StandardCharsets.US_ASCII)));
        when(ocrEngine.extractText(any(), eq("application/pdf")))
                .thenReturn("  Extracted Vietnamese OCR content  ");

        processingService.processJob(new OcrJobMessage(att.getId(), doc.getId(), queuedAt));

        Attachment updated = attachments.findById(att.getId()).orElseThrow();
        assertThat(updated.getOcrStatus()).isEqualTo(OcrStatus.DONE);
        assertThat(updated.getOcrText()).isEqualTo("Extracted Vietnamese OCR content");
        assertThat(updated.getOcrError()).isNull();
        verify(storage, never()).delete(anyString(), anyString());
        verify(storage, never()).put(anyString(), anyString(), any(), any(Long.class), anyString());
    }

    @Test
    void processJob_permanentFailureMarksFailedWithoutRethrow() {
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = pendingScan(128L, queuedAt);

        when(storage.get("attachments", att.getStorageKey()))
                .thenReturn(new ByteArrayInputStream("%PDF-1.4\nbad".getBytes(StandardCharsets.US_ASCII)));
        when(ocrEngine.extractText(any(), eq("application/pdf")))
                .thenThrow(new OcrPermanentException("Corrupted PDF page stream"));

        processingService.processJob(new OcrJobMessage(att.getId(), doc.getId(), queuedAt));

        Attachment updated = attachments.findById(att.getId()).orElseThrow();
        assertThat(updated.getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(updated.getOcrError()).isEqualTo("Corrupted PDF page stream");
        verify(storage, never()).delete(anyString(), anyString());
    }

    @Test
    void processJob_oversizeStreamAbortsAndMarksFailed() {
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = pendingScan(100L, queuedAt);
        byte[] huge = new byte[(int) ocrProperties.getMaxFileSizeBytes() + 64];

        when(storage.get("attachments", att.getStorageKey())).thenReturn(new ByteArrayInputStream(huge));

        processingService.processJob(new OcrJobMessage(att.getId(), doc.getId(), queuedAt));

        Attachment updated = attachments.findById(att.getId()).orElseThrow();
        assertThat(updated.getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(updated.getOcrError()).contains("size limit");
        verifyNoInteractions(ocrEngine);
    }

    @Test
    void processJob_transientFailureRethrows_andDeadLetterMarksFailed() {
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = pendingScan(128L, queuedAt);

        when(storage.get("attachments", att.getStorageKey()))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "MinIO down"));

        OcrJobMessage msg = new OcrJobMessage(att.getId(), doc.getId(), queuedAt);
        assertThatThrownBy(() -> processingService.processJob(msg))
                .isInstanceOf(OcrTransientException.class);
        assertThat(attachments.findById(att.getId()).orElseThrow().getOcrStatus())
                .isEqualTo(OcrStatus.PENDING);

        processingService.handleDeadLetter(msg);
        Attachment dead = attachments.findById(att.getId()).orElseThrow();
        assertThat(dead.getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(dead.getOcrError()).contains("Original file is intact");
    }

    @Test
    void processJob_ignoresSupersededNonCurrentOrMismatchedQueueTimestamp() {
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = pendingScan(128L, queuedAt);
        att.setCurrent(false);
        attachments.saveAndFlush(att);

        processingService.processJob(new OcrJobMessage(att.getId(), doc.getId(), queuedAt));
        verifyNoInteractions(storage, ocrEngine);

        att.setCurrent(true);
        attachments.saveAndFlush(att);
        processingService.processJob(new OcrJobMessage(att.getId(), doc.getId(), queuedAt.minusSeconds(10)));
        verifyNoInteractions(storage, ocrEngine);
    }

    @Test
    void recovery_marksOnlyStalePendingRowsFailed() {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment stale = pendingScan(128L, now.minus(ocrProperties.getPendingStaleTimeout()).minusSeconds(60));
        Attachment fresh = pendingScan(128L, now.minusSeconds(10));

        OcrJobRecovery recovery = new OcrJobRecovery(attachments, ocrProperties, tx);
        recovery.recoverStalePendingJobs();

        assertThat(attachments.findById(stale.getId()).orElseThrow().getOcrStatus())
                .isEqualTo(OcrStatus.FAILED);
        assertThat(attachments.findById(fresh.getId()).orElseThrow().getOcrStatus())
                .isEqualTo(OcrStatus.PENDING);
    }
}
