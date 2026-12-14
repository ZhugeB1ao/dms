package com.example.documentservice.client;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import org.springframework.beans.factory.annotation.Autowired;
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
import java.util.Optional;

/**
 * Hỏi category-service một danh mục có đang hoạt động không, qua GET /api/categories/active?type=... (chỉ trả danh mục is_active).
 * shortcut: mỗi lần kiểm tra là một request không cache, thêm cache ngắn hạn khi category-service thành điểm nghẽn.
 */
@Component
public class CatalogClient {
    public enum Type { DOC_TYPE, URGENCY, CONFIDENTIALITY, SEND_METHOD }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Item(Long id, String code, String name, String symbol) {}

    private final RestClient http;

    public CatalogClient(String baseUrl, String token) {
        this(baseUrl, token, "");
    }

    @Autowired
    public CatalogClient(
            @Value("${catalog.base-url}") String baseUrl,
            @Value("${catalog.token}") String token,
            @Value("${app.security.gateway-secret:}") String gatewaySecret) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(3));
        RestClient.Builder builder = RestClient.builder().baseUrl(baseUrl).requestFactory(factory)
                .defaultHeader("Authorization", "Bearer " + token);
        if (gatewaySecret != null && !gatewaySecret.isBlank()) {
            builder.defaultHeader("X-User-Role", "EMPLOYEE")
                    .defaultHeader("X-Gateway-Secret", gatewaySecret.trim());
        }
        this.http = builder.build();
    }

    public boolean isActive(Type type, long id) {
        return findActive(type, id).isPresent();
    }

    /** Ký hiệu loại văn bản dùng trong số hiệu (vd. QĐ), không có ký hiệu thì dùng mã. Empty nếu loại không còn hoạt động. */
    public Optional<String> docTypeSymbol(long id) {
        return findActive(Type.DOC_TYPE, id).map(i -> i.symbol() == null || i.symbol().isBlank() ? i.code() : i.symbol());
    }

    /** Tên hiển thị của danh mục đang hoạt động (vd. phương thức gửi), fallback sang mã nếu tên trống. */
    public Optional<String> activeName(Type type, long id) {
        return findActive(type, id).map(i -> i.name() == null || i.name().isBlank() ? i.code() : i.name());
    }

    /** @throws ResponseStatusException 503 nếu category-service không trả lời, để không nhầm với "danh mục không hợp lệ" */
    private Optional<Item> findActive(Type type, long id) {
        try {
            List<Item> active = http.get().uri("/api/categories/active?type={type}", type)
                    .retrieve().body(new ParameterizedTypeReference<>() {});
            return active == null ? Optional.empty() : active.stream().filter(i -> i.id() != null && i.id() == id).findFirst();
        } catch (RestClientException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Category service unavailable");
        }
    }
}
