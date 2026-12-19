package com.example.common.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;
import java.util.Set;

/**
 * Authenticates requests via gateway X-User-Role + X-Gateway-Secret headers,
 * with an optional local mock Bearer token fallback when mockEnabled is true.
 */
public class GatewayOrMockAuthFilter extends OncePerRequestFilter {

    private static final Set<String> ALLOWED_ROLES = Set.of("ADMIN", "MANAGER", "EMPLOYEE");

    private final String gatewaySecret;
    private final boolean mockEnabled;

    public GatewayOrMockAuthFilter(String gatewaySecret, boolean mockEnabled) {
        this.gatewaySecret = gatewaySecret != null ? gatewaySecret.trim() : "";
        this.mockEnabled = mockEnabled;
    }

    public GatewayOrMockAuthFilter() {
        this("", true);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String roleHeader = request.getHeader("X-User-Role");

        if (roleHeader != null && !roleHeader.isBlank()) {
            if (GatewaySecretValidator.matches(gatewaySecret, request.getHeader("X-Gateway-Secret"))) {
                String role = roleHeader.trim().toUpperCase();
                if (ALLOWED_ROLES.contains(role)) {
                    setAuth("gateway-user-" + role.toLowerCase(), role);
                }
            }
        } else if (mockEnabled) {
            String authHeader = request.getHeader("Authorization");
            if (authHeader != null && authHeader.startsWith("Bearer ")) {
                String role = resolveRoleFromMockToken(authHeader.substring(7).trim());
                if (role != null) {
                    setAuth("mock-user-" + role.toLowerCase(), role);
                }
            }
        }

        filterChain.doFilter(request, response);
    }

    private void setAuth(String principal, String role) {
        UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    private String resolveRoleFromMockToken(String token) {
        return switch (token) {
            case "mock-admin-token", "ADMIN" -> "ADMIN";
            case "mock-manager-token", "MANAGER" -> "MANAGER";
            case "mock-employee-token", "EMPLOYEE" -> "EMPLOYEE";
            default -> null;
        };
    }
}
