package com.hsu.gateway.filter;

import com.example.authservice.grpc.TokenValidationRequest;
import com.example.authservice.grpc.TokenValidationResponse;
import com.example.authservice.grpc.TokenValidationServiceGrpc.TokenValidationServiceBlockingStub;
import com.example.common.security.GatewayIdentity;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import net.devh.boot.grpc.client.inject.GrpcClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

@Slf4j
@Component
@Order(3) // Chạy sau RequestLoggingFilter (@Order(2)); rate limiting được xử lý tại Edge Nginx
public class JwtAuthFilter extends OncePerRequestFilter {

    @GrpcClient("auth-service")
    private TokenValidationServiceBlockingStub tokenValidationStub;

    @Value("${gateway.shared-secret:}")
    private String gatewaySecret;

    // Khóa chung với các dịch vụ phía sau để chúng kiểm chữ ký danh tính (xem GatewayIdentity). Chưa đặt thì không ký:
    // file-service và ai-service sẽ từ chối, các service còn lại dựa vào X-Gateway-Secret.
    @Value("${identity.signing-key:}")
    private String signingKey;

    private static final long GRPC_DEADLINE_SECONDS = 3L;
    /** Header do gateway tự gắn: client gửi lên đều bị gỡ, không bao giờ chuyển tiếp nguyên văn. */
    private static final Set<String> IDENTITY_HEADERS = Set.of(
            "x-user-id", "x-user-name", "x-user-role", "x-department-id", "x-user-ts", "x-user-sig", "x-request-id",
            "x-gateway-secret"
    );
    /** Tên người dùng đã xác thực, để RequestLoggingFilter ghi vào access log. */
    static final String USER_ATTRIBUTE = "gateway.user";

    // Danh sách các URL công khai không cần kiểm tra Token
    private static final List<String> PUBLIC_PATHS = List.of(
            "/api/auth/login",
            "/api/auth/refresh",
            "/api/auth/logout",
            "/api/auth/forgot-password",
            "/api/ai/health",
            "/health",
            "/actuator/health",
            // Swagger UI của gateway (trang, webjar và tài liệu OpenAPI), xem com.hsu.gateway.docs
            "/swagger-ui",
            "/swagger-ui.html",
            "/webjars",
            "/v3/api-docs"
    );

    /** Còn mật khẩu tạm thì chỉ được xem hồ sơ của mình và đổi mật khẩu (login, refresh, logout vốn đã công khai). */
    private static final Set<String> TEMP_PASSWORD_PATHS = Set.of("/api/accounts/me", "/api/accounts/me/change-password");

    /** Đường dẫn không cần token (khớp chính xác hoặc theo ranh giới segment '/'). */
    public static boolean isPublic(String path) {
        if (path == null) return false;
        return PUBLIC_PATHS.stream().anyMatch(p -> path.equals(p) || path.startsWith(p + "/"));
    }

    private static boolean isCorsPreflight(HttpServletRequest request) {
        return "OPTIONS".equalsIgnoreCase(request.getMethod())
                && request.getHeader("Origin") != null
                && request.getHeader("Access-Control-Request-Method") != null;
    }

    private static boolean isIdentityHeader(String name) {
        return name != null && IDENTITY_HEADERS.contains(name.toLowerCase(Locale.ROOT));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        String path = request.getRequestURI();

        // Chỉ bỏ qua các path công khai hoặc preflight CORS hợp lệ; luôn gỡ bỏ header X-User-* giả từ client
        if (isCorsPreflight(request) || isPublic(path)) {
            chain.doFilter(wrap(request), response);
            return;
        }

        // Kiểm tra Header Authorization
        String authHeader = request.getHeader("Authorization");
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            rejectUnauthorized(response, "Missing or invalid Authorization header (expected Bearer <token>).");
            return;
        }

        String token = authHeader.substring(7).trim();

        // Gọi gRPC sang auth-service (kèm deadline tránh treo vô hạn nếu auth-service đơ).
        // Chỉ lệnh này nằm trong try: lỗi của service phía sau không được báo thành "dịch vụ xác thực không khả dụng".
        TokenValidationResponse validationResponse;
        try {
            var stub = tokenValidationStub.withDeadlineAfter(GRPC_DEADLINE_SECONDS, TimeUnit.SECONDS);
            validationResponse = (stub != null ? stub : tokenValidationStub).validateToken(
                    TokenValidationRequest.newBuilder().setToken(token).build()
            );
        } catch (Exception e) {
            log.error("Lỗi khi kết nối gRPC tới auth-service: {}", e.getMessage());
            reject(response, HttpServletResponse.SC_SERVICE_UNAVAILABLE, "Service Unavailable",
                    "Authentication service is unavailable. Please try again later.");
            return;
        }

        if (!validationResponse.getIsValid()) {
            rejectUnauthorized(response, validationResponse.getErrorMessage());
            return;
        }

        request.setAttribute(USER_ATTRIBUTE, validationResponse.getUsername());

        if (validationResponse.getMustChangePassword() && !TEMP_PASSWORD_PATHS.contains(path)) {
            reject(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden", "You must change your temporary password before accessing other features.");
            return;
        }

        // Phân quyền theo role: ADMIN dùng mọi API, role khác chỉ hỏi đáp AI (xem RoleAccessPolicy)
        if (!RoleAccessPolicy.permits(validationResponse.getRole(), path)) {
            log.warn("RBAC: '{}' (role '{}') bị chặn {} {}", validationResponse.getUsername(), validationResponse.getRole(), request.getMethod(), path);
            reject(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden", "Your account does not have permission to perform this action.");
            return;
        }

        // Token hợp lệ -> chèn header danh tính (X-User-*), secret của gateway và chữ ký để các service phía sau tin được
        HeaderMapRequestWrapper requestWrapper = wrap(request);
        String userId = String.valueOf(validationResponse.getUserId());
        // Username có thể có chữ có dấu, mà header HTTP chỉ an toàn với ASCII: gửi dạng percent-encoding (UTF-8) và ký đúng chuỗi đó
        String userName = URLEncoder.encode(validationResponse.getUsername(), StandardCharsets.UTF_8);
        String departmentId = String.valueOf(validationResponse.getDepartmentId());
        requestWrapper.addHeader("X-User-Id", userId);
        requestWrapper.addHeader("X-User-Name", userName);
        requestWrapper.addHeader("X-User-Role", validationResponse.getRole());
        requestWrapper.addHeader("X-Department-Id", departmentId);
        requestWrapper.addHeader("X-Gateway-Secret", gatewaySecret != null ? gatewaySecret : "");
        if (signingKey != null && !signingKey.isBlank()) {
            long ts = System.currentTimeMillis() / 1000;
            requestWrapper.addHeader("X-User-Ts", Long.toString(ts));
            requestWrapper.addHeader("X-User-Sig", GatewayIdentity.sign(
                    signingKey, userId, userName, validationResponse.getRole(), departmentId, ts));
        }

        chain.doFilter(requestWrapper, response);
    }

    /** Bọc request và chuyển mã yêu cầu (do RequestLoggingFilter gán) xuống service phía sau để ghép log nhiều service. */
    private static HeaderMapRequestWrapper wrap(HttpServletRequest request) {
        HeaderMapRequestWrapper wrapper = new HeaderMapRequestWrapper(request);
        Object requestId = request.getAttribute(RequestLoggingFilter.REQUEST_ID_ATTRIBUTE);
        if (requestId != null) wrapper.addHeader("X-Request-Id", requestId.toString());
        return wrapper;
    }

    private void rejectUnauthorized(HttpServletResponse response, String message) throws IOException {
        reject(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized", message != null ? message : "Unauthorized");
    }

    private void reject(HttpServletResponse response, int status, String error, String message) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write(String.format("{\"error\":\"%s\",\"message\":\"%s\"}", error, escapeJson(message)));
    }

    private static String escapeJson(String input) {
        if (input == null) return "";
        StringBuilder sb = new StringBuilder();
        for (char c : input.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < ' ') {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        return sb.toString();
    }

    // Lớp bọc request để thêm Header tùy biến chuyển tiếp cho downstream service
    private static class HeaderMapRequestWrapper extends HttpServletRequestWrapper {
        // Dùng CASE_INSENSITIVE_ORDER để không phân biệt hoa/thường và chống client giả mạo header X-User-*
        private final Map<String, String> customHeaders = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        public HeaderMapRequestWrapper(HttpServletRequest request) {
            super(request);
        }
        public void addHeader(String name, String value) {
            customHeaders.put(name, value);
        }
        @Override
        public String getHeader(String name) {
            if (customHeaders.containsKey(name)) return customHeaders.get(name);
            return isIdentityHeader(name) ? null : super.getHeader(name);
        }
        @Override
        public Enumeration<String> getHeaders(String name) {
            if (customHeaders.containsKey(name)) {
                return Collections.enumeration(List.of(customHeaders.get(name)));
            }
            return isIdentityHeader(name) ? Collections.emptyEnumeration() : super.getHeaders(name);
        }
        @Override
        public Enumeration<String> getHeaderNames() {
            Set<String> set = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
            Enumeration<String> e = super.getHeaderNames();
            while (e.hasMoreElements()) {
                String h = e.nextElement();
                if (!isIdentityHeader(h)) {
                    set.add(h);
                }
            }
            set.addAll(customHeaders.keySet());
            return Collections.enumeration(set);
        }
    }
}