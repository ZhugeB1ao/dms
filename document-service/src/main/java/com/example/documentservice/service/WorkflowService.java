package com.example.documentservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AssigneeResponse;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.PendingApprovalsResponse;
import com.example.documentservice.dto.ReviewerResponse;
import com.example.documentservice.entity.ApprovalStep;
import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentHistory;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.HistoryAction;
import com.example.documentservice.repository.ApprovalStepRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.NumberCounterRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BinaryOperator;
import java.util.stream.Collectors;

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
    private final DocumentRepository documentRepository;
    private final DocumentHistoryRepository histories;

    /** Tên của các tài khoản xuất hiện trên một văn bản người gọi xem được, vì các API văn bản chỉ trả id. */
    public List<AssigneeResponse> participants(Caller caller, long id) {
        Document d = documents.requireVisible(caller, id);
        var ids = new LinkedHashSet<Long>();
        ids.add(d.getOwnerId());
        ids.add(d.getCurrentApproverId());
        ids.add(d.getAssigneeId());
        ids.add(d.getAssignedBy());
        // Lịch sử kèm cả người được giao trước đó (giao lại), giao diện cần tên của họ
        documents.history(caller, id).forEach(h -> {
            ids.add(h.actorId());
            ids.add(h.assigneeId());
        });
        ids.remove(null);
        return ids.stream().map(accounts::find).flatMap(Optional::stream)
                .map(a -> new AssigneeResponse(a.getId(), a.getUsername())).toList();
    }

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

    /** "Chờ tôi duyệt" (US20, US21): đúng những văn bản người gọi bấm Phê duyệt được, trình sau đứng trước. */
    // shortcut: lọc và sắp xếp cả hộp duyệt trong bộ nhớ; chuyển thành query nếu một hộp lên tới vài nghìn văn bản
    public PendingApprovalsResponse pendingApprovals(Caller caller, DocumentDirection direction, Long docTypeId, int page, int size) {
        if (!caller.isAdmin() && !"MANAGER".equals(caller.role())) {
            throw error(HttpStatus.FORBIDDEN, "Only Admin or Manager can approve documents");
        }
        List<Document> pending = documentRepository.findAll(DocumentService.visibleToSpec(caller)
                        .and((root, query, cb) -> cb.equal(root.get("status"), DocumentStatus.PENDING_PUBLICATION)))
                .stream().filter(d -> canApprove(caller, d)).toList();
        Map<Long, Instant> submitted = histories
                .findByDocumentIdInAndAction(pending.stream().map(Document::getId).toList(), HistoryAction.SUBMIT).stream()
                .collect(Collectors.toMap(DocumentHistory::getDocumentId, DocumentHistory::getCreatedAt,
                        BinaryOperator.maxBy(Comparator.<Instant>naturalOrder())));
        Comparator<Document> bySubmitTime = Comparator.comparing(d -> submitted.getOrDefault(d.getId(), d.getCreatedAt()));
        List<Document> filtered = pending.stream()
                .filter(d -> direction == null || d.getDirection() == direction)
                .filter(d -> docTypeId == null || Objects.equals(d.getDocTypeId(), docTypeId))
                .sorted(bySubmitTime.thenComparing(Document::getId).reversed())
                .toList();
        var names = new HashMap<Long, String>();
        var content = filtered.stream().skip((long) page * size).limit(size)
                .map(d -> new PendingApprovalsResponse.Item(DocumentResponse.from(d),
                        names.computeIfAbsent(d.getOwnerId(), this::accountName),
                        submitted.getOrDefault(d.getId(), d.getCreatedAt())))
                .toList();
        return new PendingApprovalsResponse(content, page, size, filtered.size(), (filtered.size() + size - 1) / size,
                pending.size());
    }

    /** Cùng điều kiện với approve: đang chờ duyệt, không phải của chính mình, Admin hoặc đang giữ lượt. */
    private static boolean canApprove(Caller caller, Document d) {
        boolean awaiting = d.getCurrentApproverId() != null || d.getCurrentApproverDepartmentId() != null;
        if (!awaiting || d.getDirection() == DocumentDirection.INCOMING || d.getOwnerId() == caller.id()) return false;
        return caller.isAdmin() || (holdsTurn(caller, d)
                && (d.getApprovalStep() != null || hasAuthority(caller.role(), caller.departmentId(), d)));
    }

    /**
     * Người chọn được khi trình: chưa cấu hình thì Manager đang hoạt động của đơn vị ban hành, đã cấu hình thì người giữ
     * cấp 1 (submit bỏ qua approverId trong trường hợp này). Người soạn không tự duyệt nên không có trong danh sách.
     */
    public List<ReviewerResponse> reviewers(Caller caller, long id) {
        DocumentResponse d = documents.get(caller, id);
        if (d.ownerId() != caller.id()) throw error(HttpStatus.FORBIDDEN, "Only the owner can submit this document");
        if (d.status() != DocumentStatus.DRAFT) throw error(HttpStatus.CONFLICT, "Only a draft can be submitted");
        var flow = steps.findByDocTypeIdAndDocumentIdIsNullOrderByStepOrder(d.docTypeId());
        var level = flow.isEmpty() ? null : flow.get(0);
        var candidates = level != null && level.getApproverUserId() != null
                ? accounts.find(level.getApproverUserId()).filter(ApprovalFlowService::canApprove).stream().toList()
                : accounts.listActive(level == null ? d.departmentId() : level.getApproverDepartmentId(), "MANAGER");
        // Đơn vị không còn Manager nào khác: submit vẫn nhận Admin, nên đưa Admin của đơn vị ra cho chọn
        if (level == null && candidates.stream().allMatch(a -> a.getId() == caller.id())) {
            candidates = accounts.listActive(d.departmentId(), "ADMIN");
        }
        return candidates.stream().filter(a -> a.getId() != caller.id())
                .map(a -> new ReviewerResponse(a.getId(), a.getUsername())).toList();
    }

    private String accountName(long id) {
        return accounts.find(id).map(AccountInfo::getUsername).filter(name -> !name.isEmpty()).orElse("User #" + id);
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
