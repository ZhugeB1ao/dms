package com.example.common.security;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GatewaySecretValidatorTest {

    @Test
    void optionalMatchesAllowsBlankExpectedAndValidatesTrimmedSecret() {
        assertTrue(GatewaySecretValidator.matches("", null));
        assertTrue(GatewaySecretValidator.matches("   ", "anything"));
        assertTrue(GatewaySecretValidator.matches(" s3cret ", " s3cret "));
        assertFalse(GatewaySecretValidator.matches("s3cret", null));
        assertFalse(GatewaySecretValidator.matches("s3cret", "wrong!"));
    }

    @Test
    void requiredMatchesFailsClosedWhenExpectedEmptyOrMissing() {
        byte[] expected = "tok-123".getBytes(StandardCharsets.UTF_8);
        assertFalse(GatewaySecretValidator.matchesRequired(new byte[0], ""));
        assertFalse(GatewaySecretValidator.matchesRequired(null, "tok-123"));
        assertFalse(GatewaySecretValidator.matchesRequired(expected, null));
        assertFalse(GatewaySecretValidator.matchesRequired(expected, "tok-124"));
        assertTrue(GatewaySecretValidator.matchesRequired(expected, "tok-123"));
    }
}
