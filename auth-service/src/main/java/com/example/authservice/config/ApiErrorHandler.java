package com.example.authservice.config;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.Map;

/** Khuôn lỗi chung của các service: {status, error, message[, fieldErrors]}; request hỏng không lộ tên lớp Java. */
@RestControllerAdvice
public class ApiErrorHandler {

    @ExceptionHandler({MethodArgumentTypeMismatchException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Map<String, Object>> handleMalformed(Exception ex) {
        return badRequest("Malformed request: check parameter types and the JSON body", Map.of());
    }

    private static ResponseEntity<Map<String, Object>> badRequest(String message, Map<String, String> fieldErrors) {
        HttpStatus status = HttpStatus.BAD_REQUEST;
        return ResponseEntity.status(status).body(Map.of(
                "status", status.value(),
                "error", status.getReasonPhrase(),
                "message", message,
                "fieldErrors", fieldErrors));
    }
}
