package com.example.documentservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.HistoryAction;
import com.example.documentservice.repository.NumberCounterRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.sql.SQLException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.function.Supplier;

/**
 * Trình duyệt → duyệt/từ chối → cấp số và công bố → thu hồi. Thứ tự kiểm tra của mọi thao tác: xem được (404) →
 * đúng role/đơn vị (403) → đúng trạng thái (409). Gọi service khác xong mới mở transaction, như DocumentService.
 */
@Service
@RequiredArgsConstructor
public class WorkflowService {
    private static final String ISSUE_SCOPE = "ISSUE";
    private static final ZoneId ISSUE_ZONE = ZoneId.of("Asia/Ho_Chi_Minh"); // container chạy UTC, năm của số hiệu theo giờ VN
    private static final int APPROVAL_LEVEL = 1; // v1.0 duyệt một cấp, nhiều cấp là US30

    /** PENDING_PUBLICATION chia hai bước theo current_approver_id: còn approver là đang chờ duyệt, null là đã duyệt chờ công bố. */
    private enum State { DRAFT, AWAITING_APPROVAL, APPROVED, PUBLISHED }

    /** Ma trận chuyển trạng thái: mỗi thao tác chỉ hợp lệ từ đúng một trạng thái, còn lại trả 409. */
    private static final Map<HistoryAction, State> ALLOWED_FROM = Map.of(
            HistoryAction.SUBMIT, State.DRAFT,
            HistoryAction.APPROVE, State.AWAITING_APPROVAL,
            HistoryAction.REJECT, State.AWAITING_APPROVAL,
            HistoryAction.PUBLISH, State.APPROVED,
            HistoryAction.REVOKE, State.PUBLISHED);

    private final DocumentService documents;
    private final NumberCounterRepository counters;
    private final AccountClient accounts;
    private final CatalogClient catalog;
    private final TransactionTemplate tx;

    public DocumentResponse submit(Caller caller, long id, long approverId, String comment) {
        var approver = accounts.find(approverId).filter(AccountInfo::getActive);
        return inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            if (d.getOwnerId() != caller.id()) throw error(HttpStatus.FORBIDDEN, "Only the owner can submit this document");
            requireState(d, HistoryAction.SUBMIT);
            if (approver.filter(a -> hasAuthority(a.getRole(), a.getDepartmentId(), d)).isEmpty()) {
                throw error(HttpStatus.BAD_REQUEST, "approverId must be an active Admin, or an active Manager of the document's department");
            }
            d.setCurrentApproverId(approverId);
            return move(d, HistoryAction.SUBMIT, DocumentStatus.PENDING_PUBLICATION, caller, comment);
        });
    }

    /** Duyệt xong vẫn là Hoàn thành chờ công bố, bỏ approver; cấp số là bước publish riêng. */
    public DocumentResponse approve(Caller caller, long id, String comment) {
        return inTransaction(() -> {
            Document d = lockForApprover(caller, id, HistoryAction.APPROVE);
            d.setCurrentApproverId(null);
            return move(d, HistoryAction.APPROVE, DocumentStatus.PENDING_PUBLICATION, caller, comment);
        });
    }

    public DocumentResponse reject(Caller caller, long id, String reason) {
        return inTransaction(() -> {
            Document d = lockForApprover(caller, id, HistoryAction.REJECT);
            d.setCurrentApproverId(null);
            return move(d, HistoryAction.REJECT, DocumentStatus.DRAFT, caller, reason);
        });
    }

    /** Cấp số, ghi ngày ban hành, đổi trạng thái và ghi history trong cùng một transaction. */
    public DocumentResponse publish(Caller caller, long id) {
        long docTypeId = documents.get(caller, id).docTypeId();
        String symbol = catalog.docTypeSymbol(docTypeId)
                .orElseThrow(() -> error(HttpStatus.CONFLICT, "Document type is inactive or no longer exists"));
        return inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            requireAuthority(caller, d);
            requireState(d, HistoryAction.PUBLISH);
            // Bị từ chối, sửa loại rồi duyệt lại trong lúc đang lấy ký hiệu
            if (d.getDocTypeId() != docTypeId) throw error(HttpStatus.CONFLICT, "Document changed, please try again");
            LocalDate today = LocalDate.now(ISSUE_ZONE);
            int number = counters.next(ISSUE_SCOPE, docTypeId, today.getYear());
            d.setDocNumber(number + "/" + today.getYear() + "/" + symbol);
            d.setIssueDate(today);
            d.setRevoked(false);
            return move(d, HistoryAction.PUBLISH, DocumentStatus.PUBLISHED, caller, null);
        });
    }

    /** Về Bản thảo, gắn cờ đã thu hồi, gỡ số (số cũ nằm lại trong history); công bố lại sẽ được cấp số mới. */
    public DocumentResponse revoke(Caller caller, long id, String reason) {
        return inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            // Theo card BE-4: chỉ Manager, Admin cũng không được (SRS FR5.5 và US23 còn ghi cả Admin)
            if (!"MANAGER".equals(caller.role()) || caller.departmentId() != d.getDepartmentId()) {
                throw error(HttpStatus.FORBIDDEN, "Only a Manager of the document's department can revoke it");
            }
            requireState(d, HistoryAction.REVOKE);
            String revokedNumber = d.getDocNumber();
            d.setStatus(DocumentStatus.DRAFT);
            d.setRevoked(true);
            d.setDocNumber(null);
            d.setIssueDate(null);
            documents.record(d, HistoryAction.REVOKE, DocumentStatus.PUBLISHED, caller, null, reason, revokedNumber);
            return DocumentResponse.from(d);
        });
    }

    /** Người đang giữ lượt duyệt, hoặc Admin (gỡ được văn bản kẹt khi approver nghỉ hoặc bị khóa). */
    private Document lockForApprover(Caller caller, long id, HistoryAction action) {
        Document d = documents.lockVisible(caller, id);
        requireAuthority(caller, d);
        requireState(d, action);
        if (!caller.isAdmin() && d.getCurrentApproverId() != caller.id()) {
            throw error(HttpStatus.FORBIDDEN, "Only the current approver can do this");
        }
        return d;
    }

    /** BR08: Admin mọi đơn vị, Manager chỉ đơn vị ban hành. */
    private static boolean hasAuthority(String role, long departmentId, Document d) {
        return "ADMIN".equals(role) || ("MANAGER".equals(role) && departmentId == d.getDepartmentId());
    }

    private static void requireAuthority(Caller caller, Document d) {
        if (!hasAuthority(caller.role(), caller.departmentId(), d)) {
            throw error(HttpStatus.FORBIDDEN, "Requires Admin, or Manager of the document's department");
        }
    }

    private static void requireState(Document d, HistoryAction action) {
        State state = switch (d.getStatus()) {
            case DRAFT -> State.DRAFT;
            case PENDING_PUBLICATION -> d.getCurrentApproverId() != null ? State.AWAITING_APPROVAL : State.APPROVED;
            case PUBLISHED -> State.PUBLISHED;
        };
        if (state != ALLOWED_FROM.get(action)) {
            throw error(HttpStatus.CONFLICT, "Cannot " + action + " a document in state " + state);
        }
    }

    private DocumentResponse move(Document d, HistoryAction action, DocumentStatus to, Caller actor, String comment) {
        DocumentStatus from = d.getStatus();
        d.setStatus(to);
        documents.record(d, action, from, actor, APPROVAL_LEVEL, comment, d.getDocNumber());
        return DocumentResponse.from(d);
    }

    /** US31: chờ khóa quá lâu (lock_timeout) thì rollback, văn bản giữ nguyên trạng thái và người gọi được báo thử lại. */
    private DocumentResponse inTransaction(Supplier<DocumentResponse> work) {
        DocumentResponse done;
        try {
            done = tx.execute(s -> work.get());
        } catch (DataAccessException e) {
            if (!isLockTimeout(e)) throw e;
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The document or number counter is busy, please try again", e);
        }
        documents.republishEmbeddings(done.id()); // sau commit: ai-service phải bỏ quyền xem cũ, nhất là khi thu hồi
        return done;
    }

    /** Qua JPA thì Spring dịch được; qua JdbcTemplate (bộ đếm) lỗi lock_timeout của PostgreSQL không được dịch, phải xét SQLState. */
    private static boolean isLockTimeout(DataAccessException e) {
        return e instanceof PessimisticLockingFailureException
                || (e.getMostSpecificCause() instanceof SQLException sql && "55P03".equals(sql.getSQLState()));
    }

    private static ResponseStatusException error(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
