package com.example.documentservice.service;

import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.messaging.OcrJobMessage;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.service.ocr.OcrEngine;
import com.example.documentservice.service.ocr.OcrPermanentException;
import com.example.documentservice.service.ocr.OcrTransientException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.Objects;

@Slf4j
@Service
@RequiredArgsConstructor
public class OcrProcessingService {
    private static final int MAX_ERROR_LENGTH = 1000;

    private final AttachmentRepository attachments;
    private final ObjectStorage storage;
    private final FileValidator fileValidator;
    private final OcrEngine ocrEngine;
    private final OcrProperties props;
    private final TransactionTemplate tx;

    public void processJob(OcrJobMessage msg) {
        if (msg == null || msg.attachmentId() == null || msg.queuedAt() == null) {
            return;
        }
        Attachment att = attachments.findById(msg.attachmentId()).orElse(null);
        if (att == null
                || !att.isCurrent()
                || att.getOcrStatus() != OcrStatus.PENDING
                || !Objects.equals(att.getOcrQueuedAt(), msg.queuedAt())) {
            log.debug("Skipping stale or superseded OCR job {}", msg);
            return;
        }
        if (!fileValidator.isPreviewable(att.getMimeType())) {
            markFailed(msg, "OCR is not supported for MIME type " + att.getMimeType());
            return;
        }
        if (att.getFileSize() > props.getMaxFileSizeBytes()) {
            markFailed(msg, "File exceeds maximum OCR size limit");
            return;
        }

        Path tempFile = null;
        try {
            tempFile = Files.createTempFile("ocr-", extensionFor(att.getMimeType()));
            downloadWithSizeLimit(att, tempFile);
            String extracted = ocrEngine.extractText(tempFile, att.getMimeType());
            String cleanText = extracted == null ? "" : extracted.trim();
            Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
            tx.executeWithoutResult(status ->
                    attachments.markOcrDone(att.getId(), msg.queuedAt(), cleanText, now));
        } catch (OcrPermanentException e) {
            log.warn("Permanent OCR failure for attachment {}: {}", msg.attachmentId(), e.getMessage());
            markFailed(msg, e.getMessage());
        } catch (OcrTransientException e) {
            log.warn("Transient OCR failure for attachment {}: {}", msg.attachmentId(), e.getMessage());
            throw e;
        } catch (IOException e) {
            log.error("Temporary file IO error during OCR for attachment {}", msg.attachmentId(), e);
            markFailed(msg, "Unable to process temporary OCR file: " + safeMessage(e));
        } catch (RuntimeException e) {
            log.error("Unexpected OCR error for attachment {}", msg.attachmentId(), e);
            markFailed(msg, "Unexpected OCR error: " + safeMessage(e));
        } finally {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (IOException ex) {
                    log.warn("Failed to remove temp OCR file {}", tempFile, ex);
                }
            }
        }
    }

    public void handleDeadLetter(OcrJobMessage msg) {
        if (msg == null || msg.attachmentId() == null || msg.queuedAt() == null) {
            return;
        }
        markFailed(msg, "OCR failed after multiple attempts. Original file is intact.");
    }

    public void markFailed(OcrJobMessage msg, String reason) {
        String safeReason = (reason == null || reason.isBlank()) ? "OCR processing failed" : reason.trim();
        String truncated = safeReason.length() <= MAX_ERROR_LENGTH
                ? safeReason
                : safeReason.substring(0, MAX_ERROR_LENGTH);
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        tx.executeWithoutResult(status ->
                attachments.markOcrFailed(msg.attachmentId(), msg.queuedAt(), truncated, now));
    }

    private void downloadWithSizeLimit(Attachment att, Path tempFile) {
        long maxBytes = props.getMaxFileSizeBytes();
        InputStream in;
        try {
            in = storage.get(att.getBucket(), att.getStorageKey());
        } catch (ResponseStatusException e) {
            throw new OcrTransientException("Object storage unavailable", e);
        } catch (RuntimeException e) {
            throw new OcrTransientException("Failed to fetch attachment from storage", e);
        }

        try (in; OutputStream out = Files.newOutputStream(tempFile)) {
            byte[] buf = new byte[8192];
            long total = 0L;
            int read;
            while ((read = in.read(buf)) != -1) {
                total += read;
                if (total > maxBytes) {
                    throw new OcrPermanentException("File exceeds maximum OCR size limit");
                }
                out.write(buf, 0, read);
            }
            if (total == 0L) {
                throw new OcrPermanentException("Attachment file is empty");
            }
        } catch (OcrPermanentException e) {
            throw e;
        } catch (IOException e) {
            throw new OcrTransientException("Interrupted while streaming attachment from storage", e);
        }
    }

    private static String extensionFor(String mimeType) {
        return switch (mimeType.toLowerCase(Locale.ROOT)) {
            case "application/pdf" -> ".pdf";
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            default -> ".bin";
        };
    }

    private static String safeMessage(Throwable t) {
        String m = t.getMessage();
        return (m == null || m.isBlank()) ? t.getClass().getSimpleName() : m;
    }
}
