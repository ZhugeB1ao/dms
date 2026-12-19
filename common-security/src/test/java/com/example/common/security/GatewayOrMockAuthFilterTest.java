package com.example.common.security;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

class GatewayOrMockAuthFilterTest {

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void authenticatesValidGatewayRoleAndRejectsWrongSecretOrUnknownRole() throws Exception {
        GatewayOrMockAuthFilter filter = new GatewayOrMockAuthFilter("s3cret", false);

        MockHttpServletRequest valid = new MockHttpServletRequest();
        valid.addHeader("X-User-Role", "ADMIN");
        valid.addHeader("X-Gateway-Secret", "s3cret");
        filter.doFilter(valid, new MockHttpServletResponse(), new MockFilterChain());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals("ROLE_ADMIN", SecurityContextHolder.getContext().getAuthentication().getAuthorities().iterator().next().getAuthority());

        SecurityContextHolder.clearContext();
        MockHttpServletRequest badSecret = new MockHttpServletRequest();
        badSecret.addHeader("X-User-Role", "ADMIN");
        badSecret.addHeader("X-Gateway-Secret", "wrong");
        filter.doFilter(badSecret, new MockHttpServletResponse(), new MockFilterChain());
        assertNull(SecurityContextHolder.getContext().getAuthentication());

        MockHttpServletRequest badRole = new MockHttpServletRequest();
        badRole.addHeader("X-User-Role", "SUPERUSER");
        badRole.addHeader("X-Gateway-Secret", "s3cret");
        filter.doFilter(badRole, new MockHttpServletResponse(), new MockFilterChain());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void supportsBlankSecretDevModeAndOptionalMockBearerToken() throws Exception {
        GatewayOrMockAuthFilter devFilter = new GatewayOrMockAuthFilter("", true);
        MockHttpServletRequest devReq = new MockHttpServletRequest();
        devReq.addHeader("X-User-Role", "MANAGER");
        devFilter.doFilter(devReq, new MockHttpServletResponse(), new MockFilterChain());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals("ROLE_MANAGER", SecurityContextHolder.getContext().getAuthentication().getAuthorities().iterator().next().getAuthority());

        SecurityContextHolder.clearContext();
        MockHttpServletRequest mockReq = new MockHttpServletRequest();
        mockReq.addHeader("Authorization", "Bearer mock-employee-token");
        devFilter.doFilter(mockReq, new MockHttpServletResponse(), new MockFilterChain());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals("ROLE_EMPLOYEE", SecurityContextHolder.getContext().getAuthentication().getAuthorities().iterator().next().getAuthority());

        SecurityContextHolder.clearContext();
        GatewayOrMockAuthFilter prodFilter = new GatewayOrMockAuthFilter("s3cret", false);
        prodFilter.doFilter(mockReq, new MockHttpServletResponse(), new MockFilterChain());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }
}
