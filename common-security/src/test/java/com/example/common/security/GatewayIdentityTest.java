package com.example.common.security;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GatewayIdentityTest {

    private static final String KEY = "test-signing-key";

    @Test
    void verifiesValidSignatureAndDecodesUtf8Username() {
        long ts = 1700000000L;
        String encodedName = "nguy%E1%BB%85n.v%C4%83n";
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.addHeader("X-User-Id", "9");
        req.addHeader("X-User-Name", encodedName);
        req.addHeader("X-User-Role", "ADMIN");
        req.addHeader("X-Department-Id", "1");
        req.addHeader("X-User-Ts", Long.toString(ts));
        req.addHeader("X-User-Sig", GatewayIdentity.sign(KEY, "9", encodedName, "ADMIN", "1", ts));

        GatewayIdentity identity = new GatewayIdentity(KEY);
        assertTrue(identity.isConfigured());
        assertTrue(identity.verify(req, ts + 5));
        assertEquals("nguyễn.văn", GatewayIdentity.userName(req));
        assertFalse(identity.verify(req, ts + GatewayIdentity.MAX_SKEW_SECONDS + 1));
    }

    @Test
    void rejectsBlankKeyAndInvalidSignature() {
        long ts = 1700000000L;
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.addHeader("X-User-Id", "7");
        req.addHeader("X-User-Name", "bob");
        req.addHeader("X-User-Role", "ADMIN");
        req.addHeader("X-Department-Id", "1");
        req.addHeader("X-User-Ts", Long.toString(ts));
        req.addHeader("X-User-Sig", "bad-sig");

        assertFalse(new GatewayIdentity("").isConfigured());
        assertFalse(new GatewayIdentity("").verify(req, ts));
        assertFalse(new GatewayIdentity(KEY).verify(req, ts));
    }
}
