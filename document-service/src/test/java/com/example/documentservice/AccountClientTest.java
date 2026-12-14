package com.example.documentservice;

import com.example.accountservice.grpc.AccountInfo;
import com.example.accountservice.grpc.AccountInternalServiceGrpc;
import com.example.accountservice.grpc.GetAccountRequest;
import com.example.accountservice.grpc.ListActiveAccountsRequest;
import com.example.accountservice.grpc.ListActiveAccountsResponse;
import com.example.documentservice.client.AccountClient;
import io.grpc.Status;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** AccountClient thật với một account-service giả trên kênh gRPC in-process: kiểm tra ánh xạ mã lỗi. */
class AccountClientTest {

    /** id 1 tồn tại, id 500 gây lỗi INTERNAL, còn lại không có. */
    static class FakeAccountService extends AccountInternalServiceGrpc.AccountInternalServiceImplBase {
        @Override
        public void getAccount(GetAccountRequest r, StreamObserver<AccountInfo> out) {
            if (r.getId() == 1) {
                out.onNext(AccountInfo.newBuilder().setId(1).setRole("MANAGER").setDepartmentId(2).setActive(true).build());
                out.onCompleted();
            } else {
                out.onError((r.getId() == 500 ? Status.INTERNAL : Status.NOT_FOUND).asRuntimeException());
            }
        }

        @Override
        public void listActiveAccounts(ListActiveAccountsRequest r, StreamObserver<ListActiveAccountsResponse> out) {
            out.onNext(ListActiveAccountsResponse.newBuilder()
                    .addAccounts(AccountInfo.newBuilder().setId(7).setUsername(r.getRole() + "@" + r.getDepartmentId())).build());
            out.onCompleted();
        }
    }

    @Test
    void find_missingIsEmpty_butFailureIs503() throws Exception {
        String name = "fake-account-" + System.nanoTime();
        var server = InProcessServerBuilder.forName(name).directExecutor().addService(new FakeAccountService()).build().start();
        var channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        try {
            var client = new AccountClient(AccountInternalServiceGrpc.newBlockingStub(channel));

            assertThat(client.find(1)).hasValueSatisfying(a -> assertThat(a.getRole()).isEqualTo("MANAGER"));
            assertThat(client.find(2)).isEmpty();
            assertThat(client.listActive(2, "EMPLOYEE")).extracting(AccountInfo::getUsername).containsExactly("EMPLOYEE@2");
            assertUnavailable(() -> client.find(500));
            server.shutdownNow();
            assertUnavailable(() -> client.find(1));
            assertUnavailable(() -> client.listActive(2, "EMPLOYEE"));
        } finally {
            channel.shutdownNow();
            server.shutdownNow();
        }
    }

    private static void assertUnavailable(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
