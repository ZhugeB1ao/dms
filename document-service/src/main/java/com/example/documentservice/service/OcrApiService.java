package com.example.documentservice.service;

import com.example.documentservice.config.Caller;
import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.dto.AttachmentOcrResponse;
import com.example.documentservice.dto.InternalEmbedContextResponse;
import com.example.documentservice.dto.InternalOcrUpdateRequest;
import com.example.documentservice.dto.OcrAttachmentSummaryResponse;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentRecipient;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.messaging.OcrJobMessage;
import com.example.documentservice.messaging.OcrJobPublisher;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.io.InputStream;
import java.text.Normalizer;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

@Slf4j
@Service
@RequiredArgsConstructor
public class OcrApiService {
    private static final int MAX_ERROR_LENGTH = 1000;
    private static final List<String> OCR_MIME_TYPES = List.of(
            "application/pdf",
            "image/png",
            "image/jpeg",
            "image/webp"
    );

    private final AttachmentRepository attachments;
    private final DocumentRepository documents;
    private final DocumentRecipientRepository recipients;
    private final DocumentService documentService;
    private final FileValidator fileValidator;
    private final OcrProperties props;
    private final OcrJobPublisher publisher;
    private final EmbedJobPublisher embedJobPublisher;
    private final ObjectStorage storage;
    private final TransactionTemplate tx;

    public record InternalContent(String fileName, String mimeType, long fileSize, InputStream stream) {}

    public AttachmentOcrResponse triggerOcr(Caller caller, long documentId, long attachmentId) {
        documentService.requireVisible(caller, documentId);
        Attachment att = attachments.findByIdAndDocumentId(attachmentId, documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        if (!att.isCurrent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "OCR can only be run on the current attachment version");
        }
        if (!fileValidator.isPreviewable(att.getMimeType())) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                    "OCR is only supported for PDF, PNG, JPEG, and WEBP attachments");
        }
        if (att.getFileSize() > props.getMaxFileSizeBytes()) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE,
                    "File exceeds maximum OCR size limit");
        }

        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Instant staleBefore = now.minus(props.getPendingStaleTimeout());
        Integer claimed = tx.execute(status ->
                attachments.claimForOcr(att.getId(), documentId, now, staleBefore));
        if (claimed == null || claimed == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OCR is already running for this attachment");
        }

        try {
            publisher.publish(new OcrJobMessage(att.getId(), documentId, now));
        } catch (RuntimeException e) {
            log.error("Failed to publish OCR job for attachment {}", att.getId(), e);
            Instant failedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
            tx.executeWithoutResult(status ->
                    attachments.markOcrFailed(att.getId(), now,
                            "OCR queue unavailable. Please try again later.", failedAt));
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "OCR queue is currently unavailable", e);
        }

        Attachment refreshed = attachments.findByIdAndDocumentId(attachmentId, documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        return AttachmentOcrResponse.from(refreshed);
    }

    @Transactional(readOnly = true)
    public AttachmentOcrResponse getOcr(Caller caller, long documentId, long attachmentId) {
        documentService.requireReadable(caller, documentId);
        Attachment att = attachments.findByIdAndDocumentId(attachmentId, documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        if (!att.isCurrent()) documentService.requireVisible(caller, documentId);
        return AttachmentOcrResponse.from(att);
    }

    @Transactional(readOnly = true)
    public PageResponse<OcrAttachmentSummaryResponse> listOcrAttachments(
            Caller caller, String statusParam, String keyword, int page, int size) {
        StatusFilter statusFilter = parseStatusFilter(statusParam);
        String trimmedKeyword = keyword == null ? null : keyword.trim();

        Specification<Attachment> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.isTrue(root.get("isCurrent")));
            predicates.add(root.get("mimeType").in(OCR_MIME_TYPES));

            Subquery<Long> visibleDocSub = query.subquery(Long.class);
            Root<Document> docRoot = visibleDocSub.from(Document.class);
            visibleDocSub.select(docRoot.get("id")).where(
                    cb.equal(docRoot.get("id"), root.get("documentId")),
                    DocumentService.visibleToSpec(caller).toPredicate(docRoot, query, cb));
            predicates.add(cb.exists(visibleDocSub));

            if (statusFilter.notRunOnly()) {
                predicates.add(cb.isNull(root.get("ocrStatus")));
            } else if (statusFilter.status() != null) {
                predicates.add(cb.equal(root.get("ocrStatus"), statusFilter.status()));
            }

            if (trimmedKeyword != null && !trimmedKeyword.isEmpty()) {
                String pattern = "%" + DocumentService.escapeLike(trimmedKeyword.toLowerCase(Locale.ROOT)) + "%";
                Subquery<Long> docMatchSub = query.subquery(Long.class);
                Root<Document> d = docMatchSub.from(Document.class);
                docMatchSub.select(d.get("id")).where(
                        cb.equal(d.get("id"), root.get("documentId")),
                        cb.or(
                                cb.like(cb.lower(d.get("summary")), pattern, '\\'),
                                cb.and(cb.isNotNull(d.get("docNumber")),
                                        cb.like(cb.lower(d.get("docNumber")), pattern, '\\')),
                                cb.and(cb.isNotNull(d.get("incomingNumber")),
                                        cb.like(cb.lower(d.get("incomingNumber")), pattern, '\\'))));

                predicates.add(cb.or(
                        cb.like(cb.lower(root.get("fileName")), pattern, '\\'),
                        cb.and(cb.isNotNull(root.get("ocrText")),
                                cb.like(cb.lower(root.get("ocrText")), pattern, '\\')),
                        cb.exists(docMatchSub)));
            }

            return cb.and(predicates.toArray(Predicate[]::new));
        };

        Page<Attachment> result = attachments.findAll(
                spec, PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "id")));
        List<Long> docIds = result.getContent().stream().map(Attachment::getDocumentId).distinct().toList();
        Map<Long, Document> docById = docIds.isEmpty()
                ? Map.of()
                : documents.findAllById(docIds).stream()
                        .collect(Collectors.toMap(Document::getId, Function.identity()));

        return PageResponse.of(result.map(a -> OcrAttachmentSummaryResponse.from(a, docById.get(a.getDocumentId()))));
    }

    @Transactional(readOnly = true)
    public InternalContent loadInternalContent(long attachmentId) {
        Attachment att = attachments.findById(attachmentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        Document doc = documents.findById(att.getDocumentId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
        if (doc.getDeletedAt() != null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found");
        }
        return new InternalContent(
                att.getFileName(),
                att.getMimeType(),
                att.getFileSize(),
                storage.get(att.getBucket(), att.getStorageKey()));
    }

    public AttachmentOcrResponse handleInternalOcrUpdate(long attachmentId, InternalOcrUpdateRequest req) {
        Attachment att = attachments.findById(attachmentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        Document doc = documents.findById(att.getDocumentId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
        if (doc.getDeletedAt() != null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found");
        }
        if (!att.isCurrent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "OCR can only be updated for the current attachment version");
        }
        if (att.getOcrStatus() != OcrStatus.PENDING) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OCR job is not pending");
        }
        if (req.queuedAt() != null && !Objects.equals(att.getOcrQueuedAt(), req.queuedAt())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OCR job version mismatch");
        }

        String status = req.status().trim().toUpperCase(Locale.ROOT);
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Integer updated = switch (status) {
            case "PROCESSING" -> tx.execute(txStatus -> req.queuedAt() != null
                    ? attachments.touchOcrUpdatedAt(att.getId(), req.queuedAt(), now)
                    : attachments.touchOcrUpdatedAtAnyPending(att.getId(), now));
            case "DONE" -> {
                String cleanText = req.ocrText() == null ? "" : Normalizer.normalize(req.ocrText(), Normalizer.Form.NFC).replace("\u0000", "").trim(); // NFC: để ocr_search bỏ được dấu
                yield tx.execute(txStatus -> req.queuedAt() != null
                        ? attachments.markOcrDone(att.getId(), req.queuedAt(), cleanText, now)
                        : attachments.markOcrDoneAnyPending(att.getId(), cleanText, now));
            }
            case "FAILED" -> {
                String safeError = truncateError(req.ocrError());
                yield tx.execute(txStatus -> req.queuedAt() != null
                        ? attachments.markOcrFailed(att.getId(), req.queuedAt(), safeError, now)
                        : attachments.markOcrFailedAnyPending(att.getId(), safeError, now));
            }
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported OCR status: " + req.status());
        };
        if (updated == null || updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OCR job state changed concurrently");
        }
        if ("DONE".equals(status)) {
            try {
                embedJobPublisher.publishUpsert(att.getId(), att.getDocumentId());
            } catch (RuntimeException e) {
                log.warn("Best-effort embed job publish failed for attachment {}: {}", att.getId(), e.getMessage());
            }
        }
        Attachment refreshed = attachments.findById(attachmentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        return AttachmentOcrResponse.from(refreshed);
    }

    @Transactional(readOnly = true)
    public InternalEmbedContextResponse getInternalEmbedContext(long attachmentId) {
        Attachment att = attachments.findById(attachmentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        Document doc = documents.findById(att.getDocumentId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
        if (doc.getDeletedAt() != null
                || !att.isCurrent()
                || att.getOcrText() == null
                || att.getOcrText().isBlank()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Embed context not available");
        }
        // Người được xem ngoài chủ và đơn vị: người đang giữ lượt duyệt, người được giao công văn đến
        List<Long> assigneeIds = Stream.of(doc.getCurrentApproverId(), doc.getAssigneeId()).filter(Objects::nonNull).toList();
        List<Long> viewerDepartmentIds = doc.getStatus() != DocumentStatus.PUBLISHED ? List.of()
                : recipients.findByDocumentIdOrderByIdAsc(doc.getId()).stream()
                        .filter(r -> r.getDispatchStatus() == DispatchStatus.SENT && r.getDepartmentId() != null)
                        .map(DocumentRecipient::getDepartmentId).toList();
        return new InternalEmbedContextResponse(
                att.getId(),
                doc.getId(),
                att.getFileName(),
                doc.getSummary(),
                att.getOcrText(),
                doc.getDepartmentId(),
                doc.getOwnerId(),
                assigneeIds,
                doc.getStatus().name(),
                doc.getDirection().name(),
                doc.getCurrentApproverDepartmentId(),
                viewerDepartmentIds);
    }

    public void markDeadLetterFailed(OcrJobMessage msg) {
        if (msg == null || msg.attachmentId() == null || msg.queuedAt() == null) {
            return;
        }
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        tx.executeWithoutResult(txStatus -> attachments.markOcrFailed(
                msg.attachmentId(),
                msg.queuedAt(),
                "OCR failed after multiple attempts. Original file is intact.",
                now));
    }

    private static String truncateError(String reason) {
        String safe = (reason == null || reason.isBlank()) ? "OCR processing failed" : reason.trim();
        return safe.length() <= MAX_ERROR_LENGTH ? safe : safe.substring(0, MAX_ERROR_LENGTH);
    }

    private record StatusFilter(boolean notRunOnly, OcrStatus status) {}

    private static StatusFilter parseStatusFilter(String raw) {
        if (raw == null || raw.isBlank()) {
            return new StatusFilter(false, null);
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        if ("NOT_RUN".equals(normalized)) {
            return new StatusFilter(true, null);
        }
        try {
            return new StatusFilter(false, OcrStatus.valueOf(normalized));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid OCR status filter: " + raw);
        }
    }
}
