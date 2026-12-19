package com.example.accountservice.config;

import com.example.common.security.GatewayIdentity;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AccountAccessInterceptorTest {

    private static MockHttpServletRequest admin() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/accounts");
        request.addHeader("X-User-Id", "1");
        request.addHeader("X-User-Role", "ADMIN");
        return request;
    }

    private static boolean call(AccountAccessInterceptor interceptor, MockHttpServletRequest request) {
        return interceptor.preHandle(request, new MockHttpServletResponse(), new Object());
    }

    @Test
    void withNothingConfiguredTheRoleHeaderIsTrusted() {
        assertThat(call(new AccountAccessInterceptor(new GatewayIdentity(""), ""), admin())).isTrue();
    }

    @Test
    void configuredGatewaySecretMustMatch() {
        AccountAccessInterceptor interceptor = new AccountAccessInterceptor(new GatewayIdentity(""), "s3cret");
        assertThatThrownBy(() -> call(interceptor, admin())).isInstanceOf(ResponseStatusException.class);

        MockHttpServletRequest wrong = admin();
        wrong.addHeader("X-Gateway-Secret", "wrong!");
        assertThatThrownBy(() -> call(interceptor, wrong)).isInstanceOf(ResponseStatusException.class);

        MockHttpServletRequest request = admin();
        request.addHeader("X-Gateway-Secret", "s3cret");
        assertThat(call(interceptor, request)).isTrue();
    }

    @Test
    void configuredSigningKeyRejectsUnsignedIdentity() {
        AccountAccessInterceptor interceptor = new AccountAccessInterceptor(new GatewayIdentity("key"), "");
        assertThatThrownBy(() -> call(interceptor, admin())).isInstanceOf(ResponseStatusException.class);
    }
}
