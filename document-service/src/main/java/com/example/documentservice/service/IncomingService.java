package com.example.documentservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.OrganizationClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AssigneeResponse;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.IncomingCommandRequest;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.dto.RegisterIncomingRequest;
import com.example.documentservice.entity.Assignment;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.HistoryAction;
import com.example.documentservice.repository.AssignmentRepository;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.NumberCounterRepository;
import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

/**
 * Công văn đến: đăng ký (cấp số đến) → giao → nhận → hoàn thành; chưa hoàn thành thì Manager giao lại được. Thứ tự kiểm tra như quy trình duyệt:
 * xem được (404) → đúng người (403) → đúng trạng thái (409) → dữ liệu (400).
 */
@Service
@RequiredArgsConstructor
public class IncomingService {
    private static final String REGISTER_SCOPE = "INCOMING";
    private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh"); // năm của số đến và so hạn theo giờ VN

    private final DocumentService documents;
    private final AttachmentService files;
    private final DocumentRepository repository;
    private final AttachmentRepository attachments;
    private final AssignmentRepository assignments;
    private final NumberCounterRepository counters;
    private final AccountClient accounts;
    private final CatalogClient catalog;
    private final OrganizationClient organizations;
    private final ObjectMapper json;
    private final Validator validator;

    /** Đẩy tệp lên kho trước rồi mới mở transaction, để không giữ khóa bộ đếm trong lúc tải tệp. */
    public DocumentResponse register(Caller caller, String registration, MultipartFile file) {
        if (!"MANAGER".equals(caller.role())) throw error(HttpStatus.FORBIDDEN, "Only a Manager can register incoming documents");
        RegisterIncomingRequest req = parse(registration);
        requireActive(CatalogClient.Type.DOC_TYPE, req.documentTypeId());
        requireActive(CatalogClient.Type.URGENCY, req.urgencyId());
        requireActive(CatalogClient.Type.CONFIDENTIALITY, req.confidentialityId());
        requireNotBefore(req.dueAt(), req.receivedDate());
        String sender = organizations.activeName(req.sendingOrganizationId())
                .orElseThrow(() -> error(HttpStatus.BAD_REQUEST, "sendingOrganizationId does not exist or is inactive"));
        Attachment scan = file == null ? null : files.stage(caller, file);
        try {
            return documents.inTransaction(() -> {
                Document d = Document.builder().direction(DocumentDirection.INCOMING).status(DocumentStatus.NEW)
                        .docTypeId(req.documentTypeId()).summary(req.summary().trim())
                        .urgencyId(req.urgencyId()).confidentialityId(req.confidentialityId())
                        .departmentId(caller.departmentId()).ownerId(caller.id())
                        .originalNumber(req.originalNumber().trim()).senderOrganizationId(req.sendingOrganizationId()).sender(sender)
                        .receivedDate(req.receivedDate()).dueAt(req.dueAt()).build();
                int year = LocalDate.now(ZONE).getYear();
                int number = counters.next(REGISTER_SCOPE, 0, year);
                d.setRegisterYear(year);
                d.setRegisterNumber(number);
                d.setIncomingNumber(number + "/" + year);
                repository.saveAndFlush(d);
                if (scan != null) {
                    scan.setDocumentId(d.getId());
                    attachments.save(scan);
                }
                documents.record(d, HistoryAction.REGISTER, null, caller, null, null, null);
                return DocumentResponse.from(d);
            });
        } catch (RuntimeException e) {
            if (scan != null) files.discard(scan);
            throw e;
        }
    }

    @Transactional(readOnly = true)
    public PageResponse<DocumentResponse> myTasks(Caller caller, DocumentStatus status, boolean overdueOnly, int page, int size) {
        Specification<Document> mine = (root, query, cb) -> cb.and(
                cb.equal(root.get("assigneeId"), caller.id()),
                cb.isNull(root.get("deletedAt")),
                status == null ? cb.conjunction() : cb.equal(root.get("status"), status));
        if (overdueOnly) mine = mine.and(DocumentService.overdue());
        return PageResponse.of(repository.findAll(mine, PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "id")))
                .map(DocumentResponse::from));
    }

    public List<AssigneeResponse> assignees(Caller caller, long id) {
        Document d = documents.requireVisible(caller, id);
        requireRegistered(d);
        requireDepartmentManager(caller, d);
        requireNotCompleted(d);
        return accounts.listActive(d.getDepartmentId(), "EMPLOYEE").stream()
                .map(a -> new AssigneeResponse(a.getId(), a.getUsername())).toList();
    }

    public DocumentResponse transition(Caller caller, long id, IncomingCommandRequest cmd) {
        // Gọi account-service trước khi mở transaction
        Optional<AccountInfo> assignee = cmd.action() == IncomingCommandRequest.Action.ASSIGN && cmd.assigneeId() != null
                ? accounts.find(cmd.assigneeId()).filter(AccountInfo::getActive) : Optional.empty();
        return documents.inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            requireRegistered(d);
            DocumentStatus from = d.getStatus();
            String note = switch (cmd.action()) {
                case ASSIGN -> assign(caller, d, cmd, assignee);
                case ACCEPT -> accept(caller, d);
                case COMPLETE -> complete(caller, d, cmd.result());
            };
            documents.record(d, HistoryAction.valueOf(cmd.action().name()), from, caller, null, note, null);
            return DocumentResponse.from(d);
        });
    }

    private String assign(Caller caller, Document d, IncomingCommandRequest cmd, Optional<AccountInfo> assignee) {
        requireDepartmentManager(caller, d);
        requireNotCompleted(d);
        if (assignee.filter(a -> "EMPLOYEE".equals(a.getRole()) && a.getDepartmentId() == d.getDepartmentId()).isEmpty()) {
            throw error(HttpStatus.BAD_REQUEST, "assigneeId must be an active Employee of the document's department");
        }
        if (cmd.instructions() == null || cmd.instructions().isBlank()) {
            throw error(HttpStatus.BAD_REQUEST, "instructions are required");
        }
        Instant dueAt = cmd.dueAt() == null ? d.getDueAt() : cmd.dueAt();
        requireNotBefore(dueAt, d.getReceivedDate());
        d.setAssigneeId(cmd.assigneeId());
        d.setAssignedBy(caller.id());
        d.setInstructions(cmd.instructions().trim());
        d.setDueAt(dueAt);
        d.setStatus(DocumentStatus.ASSIGNED); // giao lại thì người mới phải nhận lại từ đầu
        assignments.findByDocumentIdAndCurrentTrue(d.getId()).forEach(old -> old.setCurrent(false));
        assignments.save(Assignment.builder().documentId(d.getId()).assigneeId(cmd.assigneeId()).role("PRIMARY")
                .instruction(d.getInstructions()).deadline(dueAt).assignedBy(caller.id()).current(true).build());
        return d.getInstructions();
    }

    private static String accept(Caller caller, Document d) {
        requireAssignee(caller, d);
        requireStatus(d, DocumentStatus.ASSIGNED);
        d.setStatus(DocumentStatus.PROCESSING);
        return null;
    }

    private static String complete(Caller caller, Document d, String result) {
        requireAssignee(caller, d);
        requireStatus(d, DocumentStatus.PROCESSING);
        if (result == null || result.isBlank()) throw error(HttpStatus.BAD_REQUEST, "result is required");
        d.setProcessingResult(result.trim());
        d.setStatus(DocumentStatus.COMPLETED);
        return d.getProcessingResult();
    }

    private RegisterIncomingRequest parse(String registration) {
        try {
            RegisterIncomingRequest req = json.readValue(registration, RegisterIncomingRequest.class);
            var violations = validator.validate(req);
            if (!violations.isEmpty()) {
                var first = violations.iterator().next();
                throw error(HttpStatus.BAD_REQUEST, first.getPropertyPath() + " " + first.getMessage());
            }
            return req;
        } catch (JacksonException e) {
            throw error(HttpStatus.BAD_REQUEST, "registration is not valid JSON");
        }
    }

    private void requireActive(CatalogClient.Type type, long id) {
        if (!catalog.isActive(type, id)) throw error(HttpStatus.BAD_REQUEST, type + " " + id + " does not exist or is inactive");
    }

    private static void requireNotBefore(Instant dueAt, LocalDate receivedDate) {
        if (LocalDate.ofInstant(dueAt, ZONE).isBefore(receivedDate)) {
            throw error(HttpStatus.BAD_REQUEST, "dueAt must not be before receivedDate");
        }
    }

    /** Văn bản hướng đến soạn bằng API bản thảo không có số đến và không đi theo quy trình này. */
    private static void requireRegistered(Document d) {
        if (d.getRegisterNumber() == null) throw error(HttpStatus.CONFLICT, "Not a registered incoming document");
    }

    private static void requireDepartmentManager(Caller caller, Document d) {
        if (!"MANAGER".equals(caller.role()) || caller.departmentId() != d.getDepartmentId()) {
            throw error(HttpStatus.FORBIDDEN, "Only a Manager of the document's department can assign it");
        }
    }

    private static void requireAssignee(Caller caller, Document d) {
        if (d.getAssigneeId() == null || d.getAssigneeId() != caller.id()) {
            throw error(HttpStatus.FORBIDDEN, "Only the assignee can do this");
        }
    }

    private static void requireNotCompleted(Document d) {
        if (d.getStatus() == DocumentStatus.COMPLETED) {
            throw error(HttpStatus.CONFLICT, "A completed document cannot be assigned again");
        }
    }

    private static void requireStatus(Document d, DocumentStatus expected) {
        if (d.getStatus() != expected) {
            throw error(HttpStatus.CONFLICT, "Expected a document in state " + expected + " but it is " + d.getStatus());
        }
    }

    private static ResponseStatusException error(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
