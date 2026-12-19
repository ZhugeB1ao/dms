package com.example.common.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Constant-time comparisons for shared gateway and internal tokens.
 */
public final class GatewaySecretValidator {

    private GatewaySecretValidator() {
    }

    /**
     * Optional shared-secret check (dev mode skips verification when expected is blank).
     */
    public static boolean matches(String expected, String provided) {
        String normalized = expected == null ? "" : expected.trim();
        if (normalized.isEmpty()) {
            return true;
        }
        return provided != null && MessageDigest.isEqual(
                normalized.getBytes(StandardCharsets.UTF_8),
                provided.trim().getBytes(StandardCharsets.UTF_8)
        );
    }

    /**
     * Fail-closed token check: returns false when expected is empty or provided is missing.
     */
    public static boolean matchesRequired(byte[] expected, String provided) {
        return expected != null && expected.length > 0 && provided != null
                && MessageDigest.isEqual(expected, provided.getBytes(StandardCharsets.UTF_8));
    }
}
