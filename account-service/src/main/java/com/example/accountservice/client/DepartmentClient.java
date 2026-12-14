package com.example.accountservice.client;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;

/** Hỏi department-service một đơn vị có đang hoạt động không, qua GET /api/departments/active (mọi role đã đăng nhập). */
@Component
public class DepartmentClient {
    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Item(Long id) {}

    private final RestClient http;

    public DepartmentClient(@Value("${app.department-service.url}") String baseUrl,
                            @Value("${app.security.gateway-secret:}") String gatewaySecret) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(3));
        this.http = RestClient.builder().baseUrl(baseUrl).requestFactory(factory)
                .defaultHeader("X-User-Role", "EMPLOYEE")
                .defaultHeader("X-Gateway-Secret", gatewaySecret.trim())
                .build();
    }

    /** @throws ResponseStatusException 503 nếu department-service không trả lời, để không nhầm với "đơn vị không hợp lệ" */
    public boolean isActive(long id) {
        try {
            List<Item> active = http.get().uri("/api/departments/active")
                    .retrieve().body(new ParameterizedTypeReference<>() {});
            return active != null && active.stream().anyMatch(d -> d.id() != null && d.id() == id);
        } catch (RestClientException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Department service unavailable", e);
        }
    }
}
