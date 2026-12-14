package com.example.documentservice.client;

import com.example.accountservice.grpc.AccountInfo;
import com.example.accountservice.grpc.AccountInternalServiceGrpc.AccountInternalServiceBlockingStub;
import com.example.accountservice.grpc.GetAccountRequest;
import com.example.accountservice.grpc.ListActiveAccountsRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import net.devh.boot.grpc.client.inject.GrpcClient;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

/** Hỏi account-service (gRPC) role, đơn vị, trạng thái của một tài khoản, để kiểm tra người duyệt, người được giao do client chọn. */
@Component
public class AccountClient {
    private final AccountInternalServiceBlockingStub stub;

    /** Địa chỉ cấu hình ở grpc.client.account-service.* (application.properties). */
    public AccountClient(@GrpcClient("account-service") AccountInternalServiceBlockingStub stub) {
        this.stub = stub;
    }

    /**
     * Empty khi không có tài khoản.
     *
     * @throws ResponseStatusException 503 nếu account-service không trả lời, để không nhầm với "người duyệt không hợp lệ"
     */
    public Optional<AccountInfo> find(long id) {
        try {
            return Optional.of(stub.withDeadlineAfter(3, TimeUnit.SECONDS)
                    .getAccount(GetAccountRequest.newBuilder().setId(id).build()));
        } catch (StatusRuntimeException e) {
            if (e.getStatus().getCode() == Status.Code.NOT_FOUND) return Optional.empty();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Account service unavailable", e);
        }
    }

    /** Tài khoản đang hoạt động của phòng ban theo vai trò, xếp theo username. */
    public List<AccountInfo> listActive(long departmentId, String role) {
        try {
            return stub.withDeadlineAfter(3, TimeUnit.SECONDS).listActiveAccounts(
                    ListActiveAccountsRequest.newBuilder().setDepartmentId(departmentId).setRole(role).build()).getAccountsList();
        } catch (StatusRuntimeException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Account service unavailable", e);
        }
    }
}
