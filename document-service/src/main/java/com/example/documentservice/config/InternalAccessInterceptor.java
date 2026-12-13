package com.example.documentservice.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Bảo vệ các endpoint /internal/** bằng header X-Internal-Token khớp INTERNAL_TOKEN.
 * Đóng mặc định (401) nếu chưa cấu hình token, so sánh constant-time để tránh timing attack.
 */
public class InternalAccessInterceptor implements HandlerInterceptor {
    public static final String HEADER = "X-Internal-Token";

    private final byte[] expected;

    public InternalAccessInterceptor(String token) {
        String trimmed = token == null ? "" : token.trim();
        this.expected = trimmed.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        String given = request.getHeader(HEADER);
        if (expected.length == 0 || given == null
                || !MessageDigest.isEqual(expected, given.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid or missing internal token");
        }
        return true;
    }
}
