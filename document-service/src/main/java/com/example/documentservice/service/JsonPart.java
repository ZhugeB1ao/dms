package com.example.documentservice.service;

import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** Đọc và validate phần JSON gửi kèm tệp trong request multipart. */
@Component
@RequiredArgsConstructor
class JsonPart {
    private final ObjectMapper json;
    private final Validator validator;

    <T> T read(String name, String body, Class<T> type) {
        try {
            T value = json.readValue(body, type);
            var violations = validator.validate(value);
            if (!violations.isEmpty()) {
                var first = violations.iterator().next();
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, first.getPropertyPath() + " " + first.getMessage());
            }
            return value;
        } catch (JacksonException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, name + " is not valid JSON");
        }
    }
}
