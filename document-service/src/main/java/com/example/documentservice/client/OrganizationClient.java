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

/** Hỏi organization-service cơ quan ngoài đang hoạt động, qua GET /api/organizations/active. */
@Component
public class OrganizationClient {
    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Item(Long id, String name) {}

    private final RestClient http;

    public OrganizationClient(
            @Value("${organization.base-url:http://localhost:8083}") String baseUrl,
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

    /** Tên cơ quan, empty nếu không tồn tại hoặc đã ngưng. 503 nếu organization-service không trả lời. */
    public Optional<String> activeName(long id) {
        try {
            List<Item> active = http.get().uri("/api/organizations/active").retrieve().body(new ParameterizedTypeReference<>() {});
            return active == null ? Optional.empty()
                    : active.stream().filter(i -> Objects.equals(i.id(), id)).map(Item::name).findFirst();
        } catch (RestClientException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Organization service unavailable");
        }
    }
}
