package com.example.documentservice.service;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentRequest;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.HistoryResponse;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.entity.*;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.DossierRepository;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.function.Supplier;

@Slf4j
@Service
@RequiredArgsConstructor
public class DocumentService {
    private final DocumentRepository documents;
    private final DocumentHistoryRepository histories;
    private final DossierRepository dossiers;
    private final AttachmentRepository attachments;
    private final CatalogClient catalog;
    private final EmbedJobPublisher embedJobPublisher;
    private final TransactionTemplate tx;

    // Ghi dùng TransactionTemplate chứ không @Transactional cả hàm: gọi category-service (qua mạng) xong mới mở transaction,
    // nên không giữ kết nối DB lúc chờ. Văn bản và dòng history luôn được ghi cùng một transaction.

    @Transactional(readOnly = true)
    public PageResponse<DocumentResponse> list(Caller caller, DocumentDirection direction, DocumentStatus status,
                                               Long docTypeId, Long departmentId, String keyword, boolean overdueOnly,
                                               int page, int size) {
        Specification<Document> spec = visibleTo(caller)
                .and(equal("direction", direction)).and(equal("status", status))
                .and(equal("docTypeId", docTypeId)).and(equal("departmentId", departmentId))
                .and(matchesKeyword(keyword));
        if (overdueOnly) spec = spec.and(overdue());
        return PageResponse.of(documents.findAll(spec, PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "id")))
                .map(DocumentResponse::from));
    }

    @Transactional(readOnly = true)
    public DocumentResponse get(Caller caller, long id) {
        return DocumentResponse.from(findVisible(caller, id));
    }

    @Transactional(readOnly = true)
    public List<HistoryResponse> history(Caller caller, long id) {
        findVisible(caller, id);
        return histories.findByDocumentIdOrderByIdAsc(id).stream().map(HistoryResponse::from).toList();
    }

    public DocumentResponse create(Caller caller, DocumentRequest req) {
        validate(req);
        return tx.execute(s -> {
            validateDossierChange(caller, null, req.dossierId());
            Document d = save(apply(Document.builder().ownerId(caller.id()).departmentId(caller.departmentId()).build(), req));
            record(d, HistoryAction.CREATE, null, caller);
            return DocumentResponse.from(d);
        });
    }

    public DocumentResponse update(Caller caller, long id, DocumentRequest req) {
        validate(req);
        DocumentResponse updated = tx.execute(s -> {
            Document existing = lockEditableDraft(caller, id);
            validateDossierChange(caller, existing.getDossierId(), req.dossierId());
            Document d = save(apply(existing, req));
            record(d, HistoryAction.UPDATE, DocumentStatus.DRAFT, caller);
            return DocumentResponse.from(d);
        });
        republishEmbeddings(id);
        return updated;
    }

    /** ai-service giữ bản sao quyền xem (trạng thái, đơn vị, người duyệt): văn bản đổi thì phải gửi lại, nếu không nó trả lời theo quyền cũ. */
    void republishEmbeddings(long id) {
        for (Attachment att : attachments.findByDocumentIdAndIsCurrentTrueOrderByIdDesc(id)) {
            if (att.getOcrStatus() == OcrStatus.DONE) {
                try {
                    embedJobPublisher.publishUpsert(att.getId(), id);
                } catch (RuntimeException e) {
                    log.warn("Best-effort embed job publish failed on document {} update for attachment {}: {}",
                            id, att.getId(), e.getMessage());
                }
            }
        }
    }

    /** Xóa mềm: chỉ đặt deleted_at, dòng và history vẫn còn trong DB. */
    public void delete(Caller caller, long id) {
        tx.executeWithoutResult(s -> {
            Document d = lockEditableDraft(caller, id);
            d.setDeletedAt(Instant.now());
            record(save(d), HistoryAction.DELETE, DocumentStatus.DRAFT, caller);
        });
        embedJobPublisher.publishDelete(null, id);
    }

    // ── Quyền xem ──────────────────────────────────────────────────────────────

    /**
     * Quy tắc xem (SRS chưa nêu, đây là mặc định đang áp dụng, đổi ở đúng một chỗ này): bản thảo chỉ owner thấy;
     * văn bản đã gửi duyệt/công bố thì owner, người cùng đơn vị, người đang là approver, và ADMIN đều thấy;
     * công văn đến đang xử lý thì chỉ người đăng ký, Manager của đơn vị, người được giao và ADMIN. Văn bản đã xóa mềm không ai thấy.
     */
    private static Specification<Document> visibleTo(Caller c) {
        return (root, query, cb) -> {
            var mine = cb.equal(root.get("ownerId"), c.id());
            var notDraft = cb.notEqual(root.get("status"), DocumentStatus.DRAFT);
            var processing = root.get("status").in(DocumentStatus.incomingProcessing());
            var sameDepartment = cb.equal(root.get("departmentId"), c.departmentId());
            var allowed = c.isAdmin() ? notDraft : cb.or(
                    cb.and(notDraft, cb.not(processing),
                            cb.or(sameDepartment, cb.equal(root.get("currentApproverId"), c.id()))),
                    cb.and(processing, cb.or(cb.equal(root.get("assigneeId"), c.id()),
                            "MANAGER".equals(c.role()) ? sameDepartment : cb.disjunction())));
            return cb.and(cb.isNull(root.get("deletedAt")), cb.or(mine, allowed));
        };
    }

    private static Specification<Document> equal(String field, Object value) {
        return (root, query, cb) -> value == null ? cb.conjunction() : cb.equal(root.get(field), value);
    }

    /** Công văn đến chưa hoàn thành và đã qua hạn. */
    private static Specification<Document> overdue() {
        return (root, query, cb) -> cb.and(
                root.get("status").in(DocumentStatus.NEW, DocumentStatus.ASSIGNED, DocumentStatus.PROCESSING),
                cb.lessThan(root.<Instant>get("dueAt"), Instant.now()));
    }

    private static Specification<Document> matchesKeyword(String keyword) {
        return (root, query, cb) -> {
            if (keyword == null || keyword.isBlank()) {
                return cb.conjunction();
            }
            // ponytail: upgrade LIKE scan on ocr_text to PostgreSQL GIN tsvector/pg_trgm index when corpus exceeds ~50k attachments
            String pattern = "%" + escapeLike(keyword.trim().toLowerCase(Locale.ROOT)) + "%";
            Subquery<Long> ocrSub = query.subquery(Long.class);
            Root<Attachment> attRoot = ocrSub.from(Attachment.class);
            ocrSub.select(attRoot.get("id")).where(
                    cb.equal(attRoot.get("documentId"), root.get("id")),
                    cb.isTrue(attRoot.get("isCurrent")),
                    cb.equal(attRoot.get("ocrStatus"), OcrStatus.DONE),
                    cb.isNotNull(attRoot.get("ocrText")),
                    cb.like(cb.lower(attRoot.get("ocrText")), pattern, '\\'));
            return cb.or(
                    cb.like(cb.lower(root.get("summary")), pattern, '\\'),
                    cb.and(cb.isNotNull(root.get("docNumber")),
                            cb.like(cb.lower(root.get("docNumber")), pattern, '\\')),
                    cb.and(cb.isNotNull(root.get("incomingNumber")),
                            cb.like(cb.lower(root.get("incomingNumber")), pattern, '\\')),
                    cb.exists(ocrSub));
        };
    }

    public static String escapeLike(String raw) {
        return raw.replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }

    public static Specification<Document> visibleToSpec(Caller c) {
        return visibleTo(c);
    }

    public Document requireVisible(Caller caller, long id) {
        return findVisible(caller, id);
    }

    public Document requireEditableDraft(Caller caller, long id) {
        return findEditableDraft(caller, id);
    }

    /**
     * Mọi thao tác ghi trên văn bản có sẵn phải đi qua đây (gọi trong transaction): khóa dòng trước rồi mới đọc trạng thái.
     * Không khóa thì một lần sửa chạy song song với trình duyệt/công bố sẽ ghi đè trạng thái và số hiệu.
     */
    Document lockVisible(Caller caller, long id) {
        documents.lockById(id);
        return findVisible(caller, id);
    }

    /** Như requireEditableDraft nhưng khóa dòng; chỉ gọi trong transaction. */
    Document lockEditableDraft(Caller caller, long id) {
        documents.lockById(id);
        return findEditableDraft(caller, id);
    }

    /**
     * Chạy một thao tác ghi trong transaction rồi gửi lại embed. US31: chờ khóa quá lâu (lock_timeout) thì rollback,
     * văn bản giữ nguyên trạng thái và người gọi được báo thử lại.
     */
    DocumentResponse inTransaction(Supplier<DocumentResponse> work) {
        DocumentResponse done;
        try {
            done = tx.execute(s -> work.get());
        } catch (DataAccessException e) {
            if (!isLockTimeout(e)) throw e;
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The document or number counter is busy, please try again", e);
        }
        republishEmbeddings(done.id()); // sau commit: ai-service phải bỏ quyền xem cũ, nhất là khi thu hồi
        return done;
    }

    /** Qua JPA thì Spring dịch được; qua JdbcTemplate (bộ đếm) lỗi lock_timeout của PostgreSQL không được dịch, phải xét SQLState. */
    private static boolean isLockTimeout(DataAccessException e) {
        return e instanceof PessimisticLockingFailureException
                || (e.getMostSpecificCause() instanceof SQLException sql && "55P03".equals(sql.getSQLState()));
    }

    /** Không thấy được thì 404 (không lộ văn bản có tồn tại hay không). */
    private Document findVisible(Caller caller, long id) {
        return documents.findOne(visibleTo(caller).and(equal("id", id)))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
    }

    /** Sửa/xóa: thấy được (404) → là owner (403) → còn là Bản thảo (409). */
    private Document findEditableDraft(Caller caller, long id) {
        Document d = findVisible(caller, id);
        if (d.getOwnerId() != caller.id()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the owner can change this document");
        if (d.getStatus() != DocumentStatus.DRAFT) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only a draft can be changed");
        return d;
    }

    // ── Ghi ────────────────────────────────────────────────────────────────────

    private void validate(DocumentRequest r) {
        if (r.direction() != DocumentDirection.INCOMING && (r.incomingNumber() != null || r.receivedDate() != null || r.sender() != null)) {
            throw badRequest("incomingNumber, receivedDate, sender only apply to INCOMING documents");
        }
        requireActive(CatalogClient.Type.DOC_TYPE, r.docTypeId());
        requireActive(CatalogClient.Type.URGENCY, r.urgencyId());
        requireActive(CatalogClient.Type.CONFIDENTIALITY, r.confidentialityId());
    }

    private void validateDossierChange(Caller caller, Long currentDossierId, Long targetDossierId) {
        if (Objects.equals(currentDossierId, targetDossierId)) {
            return;
        }
        if (currentDossierId != null) {
            dossiers.findById(currentDossierId).ifPresent(old -> {
                if (old.isClosed()) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT,
                            "Cannot detach or move a document from a closed dossier.");
                }
            });
        }
        if (targetDossierId != null) {
            Dossier target = dossiers.findById(targetDossierId)
                    .orElseThrow(() -> badRequest("dossierId does not exist"));
            if (!target.getDepartmentId().equals(caller.departmentId())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                        "Cannot attach a document to a dossier owned by another department.");
            }
            if (target.isClosed()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Cannot attach documents to a closed dossier.");
            }
        }
    }

    private void requireActive(CatalogClient.Type type, long id) {
        if (!catalog.isActive(type, id)) throw badRequest(type + " " + id + " does not exist or is inactive");
    }

    private static Document apply(Document d, DocumentRequest r) {
        d.setDirection(r.direction());
        d.setDocTypeId(r.docTypeId());
        d.setSummary(r.summary());
        d.setUrgencyId(r.urgencyId());
        d.setConfidentialityId(r.confidentialityId());
        d.setDossierId(r.dossierId());
        d.setIncomingNumber(r.incomingNumber());
        d.setReceivedDate(r.receivedDate());
        d.setSender(r.sender());
        return d;
    }

    private Document save(Document d) {
        try {
            return documents.saveAndFlush(d);
        } catch (DataIntegrityViolationException e) { // lỗi ràng buộc duy nhất còn lại sau validate là khóa ngoại dossier_id
            throw badRequest("dossierId does not exist");
        }
    }

    /** Ghi một dòng history; to_status là trạng thái sau thao tác (bản thảo vẫn là DRAFT, xóa mềm không đổi trạng thái). */
    private void record(Document d, HistoryAction action, DocumentStatus from, Caller actor) {
        record(d, action, from, actor, null, null, d.getDocNumber());
    }

    void record(Document d, HistoryAction action, DocumentStatus from, Caller actor,
                Integer stepOrder, String comment, String docNumberSnapshot) {
        histories.save(DocumentHistory.builder().documentId(d.getId()).action(action)
                .fromStatus(from).toStatus(d.getStatus()).actorId(actor.id())
                .stepOrder(stepOrder).comment(comment).docNumberSnapshot(docNumberSnapshot).build());
    }

    private static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
