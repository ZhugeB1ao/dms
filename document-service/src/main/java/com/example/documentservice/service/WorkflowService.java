package com.example.documentservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AssigneeResponse;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.ReviewersResponse;
import com.example.documentservice.entity.ApprovalStep;
import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.HistoryAction;
import com.example.documentservice.repository.ApprovalStepRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.NumberCounterRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Stream;

/**
 * Trình duyệt → duyệt/từ chối → cấp số và công bố → thu hồi. Thứ tự kiểm tra của mọi thao tác: xem được (404) →
 * đúng role/đơn vị (403) → đúng trạng thái (409). Gọi service khác xong mới mở transaction, như DocumentService.
 * Loại văn bản có cấu hình nhiều cấp (US30): lượt duyệt đi lần lượt qua các cấp, cấp cuối duyệt là công bố luôn.
 */
@Service
@RequiredArgsConstructor
public class WorkflowService {
    private static final String ISSUE_SCOPE = "ISSUE";
    private static final ZoneId ISSUE_ZONE = ZoneId.of("Asia/Ho_Chi_Minh"); // container chạy UTC, năm của số hiệu theo giờ VN

    /** PENDING_PUBLICATION chia hai bước: còn người hoặc đơn vị giữ lượt là đang chờ duyệt, không còn là đã duyệt chờ công bố. */
    private enum State { DRAFT, AWAITING_APPROVAL, APPROVED, PUBLISHED, INCOMING }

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
    private final ApprovalStepRepository steps;
    private final DocumentRecipientRepository recipients;

    public DocumentResponse submit(Caller caller, long id, Long approverId, String comment) {
        var approver = approverId == null ? Optional.<AccountInfo>empty() : accounts.find(approverId).filter(AccountInfo::getActive);
        // Đọc cấu hình và gọi account-service trước khi mở transaction
        long docTypeId = documents.get(caller, id).docTypeId();
        List<ApprovalStep> flow = steps.findByDocTypeIdAndDocumentIdIsNullOrderByStepOrder(docTypeId);
        // Chỉ chủ văn bản trình được nên người soạn là caller: cấp không còn ai khác duyệt được thì văn bản kẹt ở đó
        boolean stuck = !flow.stream().allMatch(level -> someoneElseCanApprove(level, caller.id()));
        return documents.inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            if (d.getOwnerId() != caller.id()) throw error(HttpStatus.FORBIDDEN, "Only the owner can submit this document");
            requireState(d, HistoryAction.SUBMIT);
            if (d.getDocTypeId() != docTypeId) throw error(HttpStatus.CONFLICT, "Document changed, please try again");
            if (flow.isEmpty()) {
                if (approver.filter(a -> a.getId() != d.getOwnerId() && hasAuthority(a.getRole(), a.getDepartmentId(), d)).isEmpty()) {
                    throw error(HttpStatus.BAD_REQUEST,
                            "approverId must be someone else: an active Admin, or an active Manager of the document's department");
                }
                d.setCurrentApproverId(approverId);
            } else {
                if (stuck) {
                    throw error(HttpStatus.BAD_REQUEST,
                            "An approval level has nobody who can approve this document; ask an Admin to change the approval flow");
                }
                // Chụp cấu hình cho lần trình này; trình lại sau khi bị từ chối bắt đầu từ cấp 1
                steps.deleteByDocumentId(d.getId());
                steps.saveAll(flow.stream().map(s -> s.toBuilder().id(null).documentId(d.getId()).build()).toList());
                giveTurn(d, flow.get(0));
            }
            return move(d, HistoryAction.SUBMIT, DocumentStatus.PENDING_PUBLICATION, caller, level(d), comment);
        });
    }

    /** Người chủ văn bản có thể chọn khi trình; loại đã cấu hình cấp duyệt thì không cần chọn. */
    public ReviewersResponse reviewers(Caller caller, long id) {
        Document d = documents.requireVisible(caller, id);
        if (d.getOwnerId() != caller.id()) throw error(HttpStatus.FORBIDDEN, "Only the owner can submit this document");
        requireState(d, HistoryAction.SUBMIT);
        if (!steps.findByDocTypeIdAndDocumentIdIsNullOrderByStepOrder(d.getDocTypeId()).isEmpty()) {
            return new ReviewersResponse(false, List.of());
        }
        // shortcut: chỉ liệt kê Admin thuộc đơn vị ban hành (API tài khoản tra theo đơn vị); Admin đơn vị khác vẫn duyệt được
        var reviewers = Stream.of("MANAGER", "ADMIN")
                .flatMap(role -> accounts.listActive(d.getDepartmentId(), role).stream())
                .filter(a -> a.getId() != caller.id())
                .map(a -> new AssigneeResponse(a.getId(), a.getUsername())).toList();
        return new ReviewersResponse(true, reviewers);
    }

    private boolean someoneElseCanApprove(ApprovalStep level, long ownerId) {
        if (level.getApproverUserId() != null) {
            // Người được cấu hình từ trước, có thể đã bị khóa, hạ quyền hoặc xóa
            return level.getApproverUserId() != ownerId
                    && accounts.find(level.getApproverUserId()).filter(ApprovalFlowService::canApprove).isPresent();
        }
        return accounts.listActive(level.getApproverDepartmentId(), "MANAGER").stream().anyMatch(a -> a.getId() != ownerId);
    }

    /**
     * Một cấp (không cấu hình): vẫn là Hoàn thành chờ công bố, cấp số là bước publish riêng.
     * Nhiều cấp: chuyển lượt sang cấp kế tiếp, cấp cuối duyệt thì cấp số và công bố trong cùng transaction.
     */
    public DocumentResponse approve(Caller caller, long id, String comment) {
        DocumentResponse seen = documents.get(caller, id);
        boolean lastLevel = seen.approvalStep() != null && steps.findByDocumentIdAndStepOrder(id, seen.approvalStep() + 1).isEmpty();
        String symbol = lastLevel ? symbolOf(seen.docTypeId()) : null; // gọi category-service trước khi mở transaction
        return documents.inTransaction(() -> {
            Document d = lockForApprover(caller, id, HistoryAction.APPROVE);
            // Người khác vừa duyệt cấp này, hoặc văn bản bị từ chối rồi trình lại
            if (!Objects.equals(d.getApprovalStep(), seen.approvalStep()) || d.getDocTypeId() != seen.docTypeId()) {
                throw error(HttpStatus.CONFLICT, "Document changed, please try again");
            }
            int level = level(d);
            Optional<ApprovalStep> next = d.getApprovalStep() == null ? Optional.empty() : steps.findByDocumentIdAndStepOrder(id, level + 1);
            boolean publishNow = d.getApprovalStep() != null && next.isEmpty();
            // Cấp duyệt đổi sau lúc đọc ở ngoài nên chưa lấy ký hiệu: công bố bây giờ sẽ ra số hiệu "…/null"
            if (publishNow && symbol == null) throw error(HttpStatus.CONFLICT, "Document changed, please try again");
            clearTurn(d);
            next.ifPresent(step -> giveTurn(d, step));
            DocumentResponse approved = move(d, HistoryAction.APPROVE, DocumentStatus.PENDING_PUBLICATION, caller, level, comment);
            if (!publishNow) return approved;
            steps.deleteByDocumentId(id);
            return issue(caller, d, symbol, level);
        });
    }

    public DocumentResponse reject(Caller caller, long id, String reason) {
        return documents.inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            // Đã duyệt, chờ công bố: không còn ai giữ lượt; quyền đơn vị trả về được, kể cả khi loại văn bản đã ngưng
            if (stateOf(d) == State.APPROVED) requireAuthority(caller, d);
            else lockForApprover(caller, id, HistoryAction.REJECT);
            int level = level(d);
            clearTurn(d);
            steps.deleteByDocumentId(id);
            return move(d, HistoryAction.REJECT, DocumentStatus.DRAFT, caller, level, reason);
        });
    }

    /** Cấp số, ghi ngày ban hành, đổi trạng thái và ghi history trong cùng một transaction. */
    public DocumentResponse publish(Caller caller, long id) {
        long docTypeId = documents.get(caller, id).docTypeId();
        String symbol = symbolOf(docTypeId);
        return documents.inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            requireAuthority(caller, d);
            requireState(d, HistoryAction.PUBLISH);
            // Bị từ chối, sửa loại rồi duyệt lại trong lúc đang lấy ký hiệu
            if (d.getDocTypeId() != docTypeId) throw error(HttpStatus.CONFLICT, "Document changed, please try again");
            return issue(caller, d, symbol, 1);
        });
    }

    private String symbolOf(long docTypeId) {
        return catalog.docTypeSymbol(docTypeId)
                .orElseThrow(() -> error(HttpStatus.CONFLICT, "Document type is inactive or no longer exists"));
    }

    private DocumentResponse issue(Caller caller, Document d, String symbol, int level) {
        LocalDate today = LocalDate.now(ISSUE_ZONE);
        int number = counters.next(ISSUE_SCOPE, d.getDocTypeId(), today.getYear());
        d.setDocNumber(number + "/" + today.getYear() + "/" + symbol);
        d.setIssueDate(today);
        d.setRevoked(false);
        return move(d, HistoryAction.PUBLISH, DocumentStatus.PUBLISHED, caller, level, null);
    }

    /** Về Bản thảo, gắn cờ đã thu hồi, gỡ số (số cũ nằm lại trong history); công bố lại sẽ được cấp số mới. */
    public DocumentResponse revoke(Caller caller, long id, String reason) {
        return documents.inTransaction(() -> {
            Document d = documents.lockVisible(caller, id);
            requireAuthority(caller, d); // US23: Manager của đơn vị ban hành hoặc Admin
            requireState(d, HistoryAction.REVOKE);
            String revokedNumber = d.getDocNumber();
            d.setStatus(DocumentStatus.DRAFT);
            d.setRevoked(true);
            d.setDocNumber(null);
            d.setIssueDate(null);
            // Bản đã thu hồi không còn là bản đã gửi: công bố lại thì gửi lại, đơn vị nhận hết quyền đọc
            recipients.findByDocumentIdOrderByIdAsc(id).forEach(r -> {
                r.setDispatchStatus(DispatchStatus.PENDING);
                r.setSentDate(null);
            });
            documents.record(d, HistoryAction.REVOKE, DocumentStatus.PUBLISHED, caller, null, reason, revokedNumber);
            return DocumentResponse.from(d);
        });
    }

    /**
     * Người đang giữ lượt duyệt, hoặc Admin (gỡ được văn bản kẹt khi approver nghỉ hoặc bị khóa). Cấp đã cấu hình có thể
     * ở đơn vị khác nên không áp BR08.
     */
    private Document lockForApprover(Caller caller, long id, HistoryAction action) {
        Document d = documents.lockVisible(caller, id);
        if (d.getApprovalStep() == null) requireAuthority(caller, d);
        requireState(d, action);
        if (!caller.isAdmin() && !holdsTurn(caller, d)) {
            throw error(HttpStatus.FORBIDDEN, "Only the current approver can do this");
        }
        // Người soạn không tự duyệt, kể cả Admin; từ chối thì được, để kéo văn bản về
        if (action == HistoryAction.APPROVE && d.getOwnerId() == caller.id()) {
            throw error(HttpStatus.FORBIDDEN, "You cannot approve your own document");
        }
        return d;
    }

    private static boolean holdsTurn(Caller caller, Document d) {
        if (!"MANAGER".equals(caller.role())) return false; // người được chỉ định mà bị hạ quyền thì mất lượt
        if (d.getCurrentApproverDepartmentId() != null) return caller.departmentId() == d.getCurrentApproverDepartmentId();
        return d.getCurrentApproverId() == caller.id();
    }

    private static void giveTurn(Document d, ApprovalStep step) {
        d.setApprovalStep(step.getStepOrder());
        d.setCurrentApproverId(step.getApproverUserId());
        d.setCurrentApproverDepartmentId(step.getApproverDepartmentId());
    }

    private static void clearTurn(Document d) {
        d.setApprovalStep(null);
        d.setCurrentApproverId(null);
        d.setCurrentApproverDepartmentId(null);
    }

    private static int level(Document d) {
        return d.getApprovalStep() == null ? 1 : d.getApprovalStep();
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

    private static State stateOf(Document d) {
        return switch (d.getStatus()) {
            case DRAFT -> State.DRAFT;
            case PENDING_PUBLICATION -> d.getCurrentApproverId() != null || d.getCurrentApproverDepartmentId() != null
                    ? State.AWAITING_APPROVAL : State.APPROVED;
            case PUBLISHED -> State.PUBLISHED;
            case NEW, ASSIGNED, PROCESSING, COMPLETED -> State.INCOMING;
        };
    }

    private static void requireState(Document d, HistoryAction action) {
        State state = stateOf(d);
        if (state != ALLOWED_FROM.get(action)) {
            throw error(HttpStatus.CONFLICT, "Cannot " + action + " a document in state " + state);
        }
        // Bản INCOMING tạo trước khi API chặn direction này: không đi tiếp tới số hiệu đi, chỉ từ chối hoặc thu hồi được
        if (d.getDirection() == DocumentDirection.INCOMING && action != HistoryAction.REJECT && action != HistoryAction.REVOKE) {
            throw error(HttpStatus.CONFLICT, "Incoming documents do not go through approval");
        }
    }

    private DocumentResponse move(Document d, HistoryAction action, DocumentStatus to, Caller actor, int level, String comment) {
        DocumentStatus from = d.getStatus();
        d.setStatus(to);
        documents.record(d, action, from, actor, level, comment, d.getDocNumber());
        return DocumentResponse.from(d);
    }

    private static ResponseStatusException error(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
