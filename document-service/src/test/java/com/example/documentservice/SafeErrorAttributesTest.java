package com.example.documentservice;

import com.example.documentservice.config.SafeErrorAttributes;
import org.junit.jupiter.api.Test;
import org.springframework.boot.web.error.ErrorAttributeOptions;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;

class SafeErrorAttributesTest {

    private static Object message(int status, Exception error) {
        var request = new MockHttpServletRequest();
        request.setAttribute("jakarta.servlet.error.status_code", status);
        request.setAttribute("jakarta.servlet.error.exception", error);
        var options = ErrorAttributeOptions.of(ErrorAttributeOptions.Include.STATUS, ErrorAttributeOptions.Include.MESSAGE);
        return new SafeErrorAttributes().getErrorAttributes(new ServletWebRequest(request), options).get("message");
    }

    @Test
    void unexpectedServerError_hidesExceptionMessage_butDeliberateOnesKeepTheirs() {
        assertThat(message(500, new IllegalStateException("insert into documents failed"))).isEqualTo("Internal server error");
        assertThat(message(503, new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Category service unavailable")))
                .asString().contains("Category service unavailable");
    }
}
