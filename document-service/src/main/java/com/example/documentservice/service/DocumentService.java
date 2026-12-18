package com.example.documentservice.service;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentFilter;
import com.example.documentservice.dto.DocumentRequest;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.HistoryResponse;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.entity.*;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AssignmentRepository;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.DossierRepository;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.Expression;
import jakarta.persistence.criteria.Predicate;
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
import java.text.Normalizer;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class DocumentService {
    private final DocumentRepository documents;
    private final DocumentHistoryRepository histories;
    private final DossierRepository dossiers;
    private final AttachmentRepository attachments;
    private final AssignmentRepository assignments;
    private final CatalogClient catalog;
    private final DepartmentClient departments;
    private final EmbedJobPublisher embedJobPublisher;
    private final TransactionTemplate tx;

    private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final String ACCENTED = "àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ";
    private static final String PLAIN = Normalizer.normalize(ACCENTED, Normalizer.Form.NFD)
            .replaceAll("\\p{M}", "").replace('đ', 'd');

    // Ghi dùng TransactionTemplate chứ không @Transactional cả hàm: gọi category-service (qua mạng) xong mới mở transaction,
    // nên không giữ kết nối DB lúc chờ. Văn bản và dòng history luôn được ghi cùng một transaction.

    @Transactional(readOnly = true)
    public PageResponse<DocumentResponse> list(Caller caller, DocumentFilter f, int page, int size) {
        var result = documents.findAll(searchSpec(caller, f), PageRequest.of(page, size, sorting(f)));
        Map<Long, String> snippets = ocrSnippets(result.getContent(), f.keyword());
        return PageResponse.of(result.map(d -> DocumentResponse.from(d, snippets.get(d.getId()))));
    }

    private Map<Long, String> ocrSnippets(List<Document> pageDocs, String keyword) {
        if (pageDocs.isEmpty() || keyword == null || keyword.isBlank()) return Map.of();
        String needle = fold(keyword.trim());
        List<Long> ids = pageDocs.stream().filter(d -> !matchesMetadata(d, needle)).map(Document::getId).toList();
        if (ids.isEmpty()) return Map.of();
        Map<Long, String> snippets = new LinkedHashMap<>();
        for (Attachment a : attachments.findByDocumentIdInAndIsCurrentTrueAndOcrStatusOrderByIdAsc(ids, OcrStatus.DONE)) {
            if (snippets.containsKey(a.getDocumentId()) || a.getOcrSearch() == null || a.getOcrText() == null) continue;
            int at = a.getOcrSearch().indexOf(needle);
            if (at < 0) continue;
            String text = a.getOcrText();
            int start = Math.max(0, Math.min(at - 60, text.length()));
            int end = Math.min(text.length(), Math.max(start, at + needle.length() + 60));
            snippets.put(a.getDocumentId(), text.substring(start, end).replaceAll("\\s+", " ").trim());
        }
        return snippets;
    }

    private static boolean matchesMetadata(Document d, String needle) {
        return containsFolded(d.getSummary(), needle) || containsFolded(d.getDocNumber(), needle)
                || containsFolded(d.getIncomingNumber(), needle) || containsFolded(d.getOriginalNumber(), needle)
                || containsFolded(d.getSender(), needle);
    }

    private static boolean containsFolded(String value, String needle) {
        return value != null && fold(value).contains(needle);
    }

    /** Dùng chung cho danh sách và xuất file, nên cả hai cùng chỉ thấy văn bản người gọi được đọc. */
    public static Specification<Document> searchSpec(Caller caller, DocumentFilter f) {
        Specification<Document> spec = readableTo(caller)
                .and(equal("direction", f.direction())).and(equal("status", f.status()))
                .and(equal("docTypeId", f.docTypeId())).and(equal("departmentId", f.departmentId()))
                .and(equal("urgencyId", f.urgencyId())).and(equal("confidentialityId", f.confidentialityId()))
                .and(equal("dossierId", f.dossierId()))
                .and(datedBetween(f.fromDate(), f.toDate()))
                .and(matchesKeyword(f.keyword()));
        if (Boolean.TRUE.equals(f.overdueOnly())) spec = spec.and(overdue());
        return spec;
    }

    /** Cột sắp xếp đã được DocumentFilter giới hạn; id xếp cuối để phân trang không lặp hay sót dòng trùng giá trị. */
    public static Sort sorting(DocumentFilter f) {
        Sort.Direction direction = "asc".equals(f.order()) ? Sort.Direction.ASC : Sort.Direction.DESC;
        Sort byId = Sort.by(direction, "id");
        return f.sort() == null ? byId : Sort.by(new Sort.Order(direction, f.sort()).nullsLast()).and(byId);
    }

    @Transactional(readOnly = true)
    public DocumentResponse get(Caller caller, long id) {
        return DocumentResponse.from(requireReadable(caller, id));
    }

    @Transactional(readOnly = true)
    public List<HistoryResponse> history(Caller caller, long id) {
        // Đơn vị nhận chỉ được đọc văn bản, không xem trao đổi nội bộ lúc duyệt
        if (documents.count(visibleTo(caller).and(equal("id", id))) == 0) {
            requireReadable(caller, id);
            return List.of();
        }
        // Mỗi dòng ASSIGN được ghi cùng transaction với đúng một dòng assignments nên hai danh sách đi song song
        var assigned = assignments.findByDocumentIdOrderByIdAsc(id).iterator();
        return histories.findByDocumentIdOrderByIdAsc(id).stream()
                .map(h -> HistoryResponse.from(h, h.getAction() == HistoryAction.ASSIGN && assigned.hasNext() ? assigned.next() : null))
                .toList();
    }

    /** ai-service hỏi lại lúc trả lời: trong các tệp tìm được, người hỏi còn được đọc tệp nào. */
    @Transactional(readOnly = true)
    public List<Long> readableAttachmentIds(Caller caller, List<Long> attachmentIds) {
        List<Attachment> current = attachments.findAllById(attachmentIds).stream().filter(Attachment::isCurrent).toList();
        List<Long> documentIds = current.stream().map(Attachment::getDocumentId).toList();
        if (documentIds.isEmpty()) return List.of();
        Set<Long> readable = documents.findAll(readableTo(caller).and((root, query, cb) -> root.get("id").in(documentIds)))
                .stream().map(Document::getId).collect(Collectors.toSet());
        return current.stream().filter(a -> readable.contains(a.getDocumentId())).map(Attachment::getId).toList();
    }

    public DocumentResponse create(Caller caller, DocumentRequest req) {
        return create(caller, req, null);
    }

    /** file (có thể null) là tệp đã nằm trong kho, được gắn vào bản thảo trong cùng transaction. */
    DocumentResponse create(Caller caller, DocumentRequest req, Attachment file) {
        validate(req);
        long departmentId = departmentFor(caller, req.departmentId(), caller.departmentId());
        return tx.execute(s -> {
            validateDossierChange(departmentId, null, req.dossierId(), false);
            Document d = save(apply(Document.builder().ownerId(caller.id()).departmentId(departmentId).build(), req));
            if (file != null) {
                file.setDocumentId(d.getId());
                attachments.save(file);
            }
            record(d, HistoryAction.CREATE, null, caller);
            return DocumentResponse.from(d);
        });
    }

    public DocumentResponse update(Caller caller, long id, DocumentRequest req) {
        validate(req);
        // Gọi department-service ngoài transaction; chỉ Admin mới đổi được đơn vị
        Long movedTo = caller.isAdmin() && req.departmentId() != null
                ? departmentFor(caller, req.departmentId(), findVisible(caller, id).getDepartmentId()) : null;
        DocumentResponse updated = tx.execute(s -> {
            Document existing = lockEditableDraft(caller, id);
            boolean moved = movedTo != null && !movedTo.equals(existing.getDepartmentId());
            long dossierDepartment = !caller.isAdmin() ? caller.departmentId() : moved ? movedTo : existing.getDepartmentId();
            validateDossierChange(dossierDepartment, existing.getDossierId(), req.dossierId(), moved);
            if (moved) existing.setDepartmentId(movedTo);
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
            // Đang chạy lại OCR hoặc chạy lại lỗi thì chữ cũ vẫn nằm trong chỉ mục AI, nên quyền vẫn phải cập nhật
            if (att.getOcrStatus() == OcrStatus.DONE || (att.getOcrText() != null && !att.getOcrText().isBlank())) {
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
     * văn bản đã gửi duyệt/công bố thì owner, người cùng đơn vị, người đang giữ lượt duyệt (hoặc Manager của đơn vị đang giữ lượt), và ADMIN đều thấy;
     * công văn đến đang xử lý thì chỉ người đăng ký, Manager của đơn vị, người được giao và ADMIN. Văn bản đã xóa mềm không ai thấy.
     */
    private static Specification<Document> visibleTo(Caller c) {
        return (root, query, cb) -> {
            var mine = cb.equal(root.get("ownerId"), c.id());
            var notDraft = cb.notEqual(root.get("status"), DocumentStatus.DRAFT);
            var processing = root.get("status").in(DocumentStatus.incomingProcessing());
            var sameDepartment = cb.equal(root.get("departmentId"), c.departmentId());
            var myTurnAsManager = "MANAGER".equals(c.role())
                    ? cb.equal(root.get("currentApproverDepartmentId"), c.departmentId()) : cb.disjunction();
            var allowed = c.isAdmin() ? notDraft : cb.or(
                    cb.and(notDraft, cb.not(processing),
                            cb.or(sameDepartment, cb.equal(root.get("currentApproverId"), c.id()), myTurnAsManager)),
                    cb.and(processing, cb.or(cb.equal(root.get("assigneeId"), c.id()),
                            "MANAGER".equals(c.role()) ? sameDepartment : cb.disjunction())));
            return cb.and(cb.isNull(root.get("deletedAt")), cb.or(mine, allowed));
        };
    }

    /** Như visibleTo, thêm: người của đơn vị nhận được đọc văn bản đã công bố và đã gửi cho đơn vị mình (chỉ đọc). */
    private static Specification<Document> readableTo(Caller c) {
        Specification<Document> sentToMyDepartment = (root, query, cb) -> {
            Subquery<Long> sent = query.subquery(Long.class);
            Root<DocumentRecipient> recipient = sent.from(DocumentRecipient.class);
            sent.select(recipient.get("id")).where(
                    cb.equal(recipient.get("documentId"), root.get("id")),
                    cb.equal(recipient.get("departmentId"), c.departmentId()),
                    cb.equal(recipient.get("dispatchStatus"), DispatchStatus.SENT));
            return cb.and(cb.isNull(root.get("deletedAt")),
                    cb.equal(root.get("status"), DocumentStatus.PUBLISHED), cb.exists(sent));
        };
        return visibleTo(c).or(sentToMyDepartment);
    }

    private static Specification<Document> equal(String field, Object value) {
        return (root, query, cb) -> value == null ? cb.conjunction() : cb.equal(root.get(field), value);
    }

    /** Công văn đến chưa hoàn thành và đã qua hạn. */
    static Specification<Document> overdue() {
        return (root, query, cb) -> cb.and(
                root.get("status").in(DocumentStatus.NEW, DocumentStatus.ASSIGNED, DocumentStatus.PROCESSING),
                cb.lessThan(root.<Instant>get("dueAt"), Instant.now()));
    }

    /** Ngày của văn bản: ngày ban hành, chưa có thì ngày đến, chưa có nữa thì ngày tạo (theo giờ VN). */
    private static Specification<Document> datedBetween(LocalDate from, LocalDate to) {
        return (root, query, cb) -> {
            if (from == null && to == null) {
                return cb.conjunction();
            }
            LocalDate first = from == null ? LocalDate.of(1900, 1, 1) : from;
            LocalDate last = to == null ? LocalDate.of(9999, 12, 30) : to;
            var issued = root.<LocalDate>get("issueDate");
            var received = root.<LocalDate>get("receivedDate");
            var created = root.<Instant>get("createdAt");
            return cb.or(
                    cb.and(cb.isNotNull(issued), cb.between(issued, first, last)),
                    cb.and(cb.isNull(issued), cb.isNotNull(received), cb.between(received, first, last)),
                    cb.and(cb.isNull(issued), cb.isNull(received),
                            cb.greaterThanOrEqualTo(created, first.atStartOfDay(ZONE).toInstant()),
                            cb.lessThan(created, last.plusDays(1).atStartOfDay(ZONE).toInstant())));
        };
    }

    private static Specification<Document> matchesKeyword(String keyword) {
        return (root, query, cb) -> {
            if (keyword == null || keyword.isBlank()) {
                return cb.conjunction();
            }
            // ponytail: quét LIKE; thêm index pg_trgm trên cột đã bỏ dấu khi kho vượt ~50k tệp
            String pattern = "%" + escapeLike(fold(keyword.trim())) + "%";
            Subquery<Long> ocrSub = query.subquery(Long.class);
            Root<Attachment> attRoot = ocrSub.from(Attachment.class);
            ocrSub.select(attRoot.get("id")).where(
                    cb.equal(attRoot.get("documentId"), root.get("id")),
                    cb.isTrue(attRoot.get("isCurrent")),
                    cb.equal(attRoot.get("ocrStatus"), OcrStatus.DONE),
                    cb.like(attRoot.get("ocrSearch"), pattern, '\\'));
            var matches = new ArrayList<Predicate>();
            for (String field : List.of("summary", "docNumber", "incomingNumber", "originalNumber", "sender")) {
                matches.add(cb.like(folded(cb, root.get(field)), pattern, '\\'));
            }
            matches.add(cb.exists(ocrSub));
            return cb.or(matches.toArray(Predicate[]::new));
        };
    }

    /** Chữ thường, bỏ dấu tiếng Việt, ngay trong câu truy vấn (translate() có ở cả PostgreSQL và H2). Chữ OCR dài thì dùng cột ocr_search. */
    private static Expression<String> folded(CriteriaBuilder cb, Expression<String> value) {
        return cb.function("translate", String.class, cb.lower(value), cb.literal(ACCENTED), cb.literal(PLAIN));
    }

    private static String fold(String text) {
        String lower = Normalizer.normalize(text, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
        for (int i = 0; i < ACCENTED.length(); i++) {
            lower = lower.replace(ACCENTED.charAt(i), PLAIN.charAt(i));
        }
        return lower;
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

    /** Chỉ cho thao tác đọc; mọi thao tác ghi phải dùng requireVisible hoặc lockVisible. */
    public Document requireReadable(Caller caller, long id) {
        return documents.findOne(readableTo(caller).and(equal("id", id)))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
    }

    /** Thêm tệp: bản thảo của mình, hoặc công văn đến mình đăng ký khi chưa hoàn thành (chỉ thêm, không thay hay xóa). */
    Document requireAttachable(Caller caller, long id) {
        Document d = findVisible(caller, id);
        if (d.getRegisterNumber() != null && d.getOwnerId() == caller.id() && d.getStatus() != DocumentStatus.COMPLETED) return d;
        return findEditableDraft(caller, id);
    }

    Document lockAttachable(Caller caller, long id) {
        documents.lockById(id);
        return requireAttachable(caller, id);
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

    void validate(DocumentRequest r) {
        // Công văn đến phải có số đến, chỉ IncomingService cấp; bản thảo INCOMING sẽ đi quy trình duyệt và nhận số hiệu đi
        if (r.direction() == DocumentDirection.INCOMING) {
            throw badRequest("Incoming documents are registered through /api/documents/incoming/register");
        }
        if (r.incomingNumber() != null || r.receivedDate() != null || r.sender() != null) {
            throw badRequest("incomingNumber, receivedDate, sender only apply to INCOMING documents");
        }
        requireActive(CatalogClient.Type.DOC_TYPE, r.docTypeId());
        requireActive(CatalogClient.Type.URGENCY, r.urgencyId());
        requireActive(CatalogClient.Type.CONFIDENTIALITY, r.confidentialityId());
    }

    /** Chỉ Admin được chọn đơn vị phụ trách; người khác giữ nguyên đơn vị của văn bản. */
    private long departmentFor(Caller caller, Long requested, long current) {
        if (!caller.isAdmin() || requested == null || requested == current) return current;
        if (departments.activeName(requested).isEmpty()) throw badRequest("departmentId does not exist or is inactive");
        return requested;
    }

    private void validateDossierChange(long departmentId, Long currentDossierId, Long targetDossierId, boolean moved) {
        if (Objects.equals(currentDossierId, targetDossierId) && !moved) {
            return;
        }
        if (currentDossierId != null && !Objects.equals(currentDossierId, targetDossierId)) {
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
            if (!target.getDepartmentId().equals(departmentId)) {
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
