package com.example.documentservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.ApprovalFlowResponse;
import com.example.documentservice.dto.ApprovalLevel;
import com.example.documentservice.entity.ApprovalStep;
import com.example.documentservice.repository.ApprovalStepRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.stream.IntStream;

/** Cấu hình cấp duyệt theo loại văn bản (Admin). Chạy quy trình nằm ở WorkflowService. */
@Service
@RequiredArgsConstructor
public class ApprovalFlowService {
    private final ApprovalStepRepository steps;
    private final AccountClient accounts;
    private final CatalogClient catalog;
    private final TransactionTemplate tx;

    public ApprovalFlowResponse get(long docTypeId) {
        return new ApprovalFlowResponse(docTypeId, steps.findByDocTypeIdAndDocumentIdIsNullOrderByStepOrder(docTypeId).stream()
                .map(s -> new ApprovalLevel(s.getApproverUserId(), s.getApproverDepartmentId())).toList());
    }

    /** Ghi đè toàn bộ các cấp của loại; văn bản đang duyệt dở giữ bản chụp cũ. */
    public ApprovalFlowResponse replace(Caller caller, long docTypeId, List<ApprovalLevel> levels) {
        requireAdmin(caller);
        if (!catalog.isActive(CatalogClient.Type.DOC_TYPE, docTypeId)) {
            throw badRequest("Document type " + docTypeId + " does not exist or is inactive");
        }
        levels.forEach(this::validate);
        tx.executeWithoutResult(s -> {
            steps.deleteByDocTypeIdAndDocumentIdIsNull(docTypeId);
            steps.saveAll(IntStream.range(0, levels.size()).mapToObj(i -> ApprovalStep.builder().docTypeId(docTypeId).stepOrder(i + 1)
                    .approverUserId(levels.get(i).userId()).approverDepartmentId(levels.get(i).departmentId()).build()).toList());
        });
        return get(docTypeId);
    }

    public void remove(Caller caller, long docTypeId) {
        requireAdmin(caller);
        tx.executeWithoutResult(s -> steps.deleteByDocTypeIdAndDocumentIdIsNull(docTypeId));
    }

    /** Người được chỉ định đích danh phải là Manager hoặc Admin đang hoạt động: kiểm lúc cấu hình và lại lúc trình. */
    static boolean canApprove(AccountInfo account) {
        return account.getActive() && ("ADMIN".equals(account.getRole()) || "MANAGER".equals(account.getRole()));
    }

    private void validate(ApprovalLevel level) {
        if ((level.userId() == null) == (level.departmentId() == null)) {
            throw badRequest("Each level needs exactly one of userId or departmentId");
        }
        if (level.userId() != null) {
            if (accounts.find(level.userId()).filter(ApprovalFlowService::canApprove).isEmpty()) {
                throw badRequest("userId " + level.userId() + " is not an active Manager or Admin");
            }
        } else if (accounts.listActive(level.departmentId(), "MANAGER").isEmpty()) {
            throw badRequest("departmentId " + level.departmentId() + " has no active Manager");
        }
    }

    private static void requireAdmin(Caller caller) {
        if (!caller.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an Admin can configure approval flows");
    }

    private static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
