package com.example.documentservice;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Có cấu hình secret thì header danh tính chỉ được tin khi request đi qua api-gateway. */
@SpringBootTest(properties = "app.security.gateway-secret=s3cret")
@AutoConfigureMockMvc
class GatewaySecretIntegrationTest {
    @Autowired MockMvc mvc;

    private int call(String secret) throws Exception {
        var request = get("/api/documents").header("X-User-Id", 1).header("X-User-Role", "ADMIN").header("X-Department-Id", 1);
        if (secret != null) request.header("X-Gateway-Secret", secret);
        return mvc.perform(request).andReturn().getResponse().getStatus();
    }

    @Test
    void identityHeaders_needTheGatewaySecret() throws Exception {
        org.assertj.core.api.Assertions.assertThat(call(null)).isEqualTo(401);
        org.assertj.core.api.Assertions.assertThat(call("wrong")).isEqualTo(401);
        org.assertj.core.api.Assertions.assertThat(call("s3cret")).isEqualTo(200);
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk()); // tài liệu API không cần danh tính
    }
}
