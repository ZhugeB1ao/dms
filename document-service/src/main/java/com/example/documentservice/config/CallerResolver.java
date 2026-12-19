package com.example.documentservice.config;

import com.example.common.security.GatewaySecretValidator;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;
import org.springframework.web.server.ResponseStatusException;

/**
 * Builds Caller from gateway headers; rejects missing or malformed headers with 401.
 * Must only receive requests via the gateway (do not expose this port externally).
 * When app.security.gateway-secret is set, X-Gateway-Secret must match in constant time.
 */
public class CallerResolver implements HandlerMethodArgumentResolver {
    private final String gatewaySecret;

    public CallerResolver(String gatewaySecret) {
        this.gatewaySecret = gatewaySecret == null ? "" : gatewaySecret.trim();
    }

    @Override
    public boolean supportsParameter(MethodParameter p) {
        return p.getParameterType() == Caller.class;
    }

    @Override
    public Object resolveArgument(MethodParameter p, ModelAndViewContainer mav, NativeWebRequest req, WebDataBinderFactory f) {
        if (!GatewaySecretValidator.matches(gatewaySecret, req.getHeader("X-Gateway-Secret"))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing identity (call through the gateway)");
        }
        try {
            return new Caller(Long.parseLong(req.getHeader("X-User-Id")), req.getHeader("X-User-Role").trim(),
                    Long.parseLong(req.getHeader("X-Department-Id")));
        } catch (RuntimeException e) { // thiếu header (null) hoặc id không phải số
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing identity (call through the gateway)");
        }
    }
}
