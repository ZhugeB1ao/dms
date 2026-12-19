package com.example.accountservice.config;

import com.example.accountservice.controller.SelfService;
import com.example.accountservice.entity.UserRole;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * /api/accounts/** chỉ cho ADMIN, trừ các API đánh dấu @SelfService (mọi người dùng đã đăng nhập).
 * Danh tính lấy từ header X-User-* do api-gateway gắn sau khi auth-service xác thực token (đúng is_active + token_version).
 * Để không ai gọi thẳng với header tự đặt: kiểm X-Gateway-Secret khi đã đặt app.security.gateway-secret, và kiểm chữ ký
 * (xem GatewayIdentity) khi đã đặt identity.signing-key. auth-service không đi qua đây mà gọi gRPC.
 * Quyết định theo handler Spring đã khớp (không tự so khớp URL nên không lệch với routing); đường dẫn lạ (404) không có
 * @SelfService nên cũng bị chặn mặc định. Sau khi qua, người gọi được đưa vào MDC để Audit ghi đúng người thực hiện.
 */
public class AccountAccessInterceptor implements HandlerInterceptor {

    private static final String[] MDC_KEYS = {"requestUser", "requestUserId", "requestId"};

    private final GatewayIdentity identity;
    private final String gatewaySecret;

    public AccountAccessInterceptor(GatewayIdentity identity, String gatewaySecret) {
        this.identity = identity;
        this.gatewaySecret = gatewaySecret != null ? gatewaySecret.trim() : "";
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!hasValidGatewaySecret(request)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Direct access forbidden (call through the gateway)");
        }
        if (identity.isConfigured() && !identity.verify(request)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing or invalid identity (call through the gateway)");
        }
        String role = request.getHeader("X-User-Role");
        if (role == null || role.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing identity (call through the gateway)");
        }
        boolean selfService = handler instanceof HandlerMethod method && method.hasMethodAnnotation(SelfService.class);
        if (!selfService && !UserRole.ADMIN.name().equals(role)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admin only");
        }
        if (request.getHeader("X-User-Name") != null) MDC.put("requestUser", GatewayIdentity.userName(request));
        MDC.put("requestUserId", request.getHeader("X-User-Id"));
        String requestId = request.getHeader("X-Request-Id");
        if (requestId != null) MDC.put("requestId", requestId);
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        for (String key : MDC_KEYS) MDC.remove(key);
    }

    private boolean hasValidGatewaySecret(HttpServletRequest request) {
        if (gatewaySecret.isEmpty()) {
            return true;
        }
        String provided = request.getHeader("X-Gateway-Secret");
        return provided != null && MessageDigest.isEqual(
                gatewaySecret.getBytes(StandardCharsets.UTF_8),
                provided.getBytes(StandardCharsets.UTF_8)
        );
    }
}
