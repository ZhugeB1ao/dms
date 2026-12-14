package com.example.documentservice.config;

import org.springframework.boot.web.error.ErrorAttributeOptions;
import org.springframework.boot.webmvc.error.DefaultErrorAttributes;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/** include-message=always trả nguyên thông điệp exception (có cả câu SQL); lỗi 5xx ngoài ý muốn thì che đi. */
@Component
public class SafeErrorAttributes extends DefaultErrorAttributes {

    @Override
    public Map<String, Object> getErrorAttributes(WebRequest request, ErrorAttributeOptions options) {
        Map<String, Object> body = super.getErrorAttributes(request, options);
        if (body.get("status") instanceof Integer status && status >= 500 && !(getError(request) instanceof ResponseStatusException)) {
            body.put("message", "Internal server error");
        }
        return body;
    }
}
