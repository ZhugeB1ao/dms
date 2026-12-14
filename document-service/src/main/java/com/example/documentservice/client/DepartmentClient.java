package com.example.documentservice.client;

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
import java.util.Objects;
import java.util.Optional;

/** Hỏi department-service phòng ban nội bộ đang hoạt động, qua GET /api/departments/active. */
@Component
public class DepartmentClient {
    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Item(Long id, String name) {}

    private final RestClient http;

    public DepartmentClient(
            @Value("${department.base-url:http://localhost:8082}") String baseUrl,
            @Value("${catalog.token}") String token,
            @Value("${app.security.gateway-secret:}") String gatewaySecret) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(3));
        RestClient.Builder builder = RestClient.builder().baseUrl(baseUrl).requestFactory(factory)
                .defaultHeader("Authorization", "Bearer " + token);
        if (gatewaySecret != null && !gatewaySecret.isBlank()) {
            builder.defaultHeader("X-User-Role", "EMPLOYEE").defaultHeader("X-Gateway-Secret", gatewaySecret.trim());
        }
        this.http = builder.build();
    }

    /** Tên phòng ban, empty nếu không tồn tại hoặc đã ngưng. 503 nếu department-service không trả lời. */
    public Optional<String> activeName(long id) {
        try {
            List<Item> active = http.get().uri("/api/departments/active").retrieve().body(new ParameterizedTypeReference<>() {});
            return active == null ? Optional.empty()
                    : active.stream().filter(i -> Objects.equals(i.id(), id)).map(Item::name).findFirst();
        } catch (RestClientException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Department service unavailable");
        }
    }
}
