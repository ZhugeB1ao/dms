package com.example.common.security;

import jakarta.servlet.http.HttpServletRequest;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.HexFormat;

/**
 * Signs and verifies HMAC-SHA256 gateway identity headers:
 * X-User-Id, X-User-Name (UTF-8 percent-encoded), X-User-Role, X-Department-Id, X-User-Ts, X-User-Sig.
 * Payload format: "id\nusername\nrole\ndepartmentId\nts".
 */
public final class GatewayIdentity {

    public static final long MAX_SKEW_SECONDS = 30;

    private final byte[] key;

    public GatewayIdentity(String key) {
        this.key = key == null ? new byte[0] : key.getBytes(StandardCharsets.UTF_8);
    }

    public boolean isConfigured() {
        return key.length > 0;
    }

    public boolean verify(HttpServletRequest request) {
        return verify(request, System.currentTimeMillis() / 1000);
    }

    public boolean verify(HttpServletRequest request, long nowSeconds) {
        String id = request.getHeader("X-User-Id");
        String name = request.getHeader("X-User-Name");
        String role = request.getHeader("X-User-Role");
        String dept = request.getHeader("X-Department-Id");
        String tsHeader = request.getHeader("X-User-Ts");
        String sig = request.getHeader("X-User-Sig");
        if (key.length == 0 || id == null || name == null || role == null || dept == null || tsHeader == null || sig == null) {
            return false;
        }
        long ts;
        try {
            ts = Long.parseLong(tsHeader);
        } catch (NumberFormatException e) {
            return false;
        }
        if (Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) {
            return false;
        }
        return MessageDigest.isEqual(
                sign(key, id, name, role, dept, ts).getBytes(StandardCharsets.UTF_8),
                sig.getBytes(StandardCharsets.UTF_8)
        );
    }

    public static String userName(HttpServletRequest request) {
        return URLDecoder.decode(request.getHeader("X-User-Name"), StandardCharsets.UTF_8);
    }

    public static String sign(String key, String userId, String username, String role, String departmentId, long ts) {
        return sign(key.getBytes(StandardCharsets.UTF_8), userId, username, role, departmentId, ts);
    }

    private static String sign(byte[] key, String userId, String username, String role, String departmentId, long ts) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            String payload = String.join("\n", userId, username, role, departmentId, Long.toString(ts));
            return HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Unable to sign gateway identity", e);
        }
    }
}
