package com.example.accountservice.config;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.LinkedHashMap;
import java.util.Map;

/** Khuôn lỗi chung của các service: {status, error, message[, fieldErrors]}; request hỏng không lộ tên lớp Java. */
@RestControllerAdvice
public class ApiErrorHandler {

    @ExceptionHandler({MethodArgumentTypeMismatchException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Map<String, Object>> handleMalformed(Exception ex) {
        return badRequest("Malformed request: check parameter types and the JSON body", Map.of());
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleBody(MethodArgumentNotValidException ex) {
        Map<String, String> fieldErrors = new LinkedHashMap<>();
        ex.getBindingResult().getFieldErrors().forEach(e -> fieldErrors.putIfAbsent(e.getField(), String.valueOf(e.getDefaultMessage())));
        return invalid(fieldErrors);
    }

    /** Method có ràng buộc trên tham số (page, size) thì Spring ném loại này. */
    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<Map<String, Object>> handleParameters(HandlerMethodValidationException ex) {
        Map<String, String> fieldErrors = new LinkedHashMap<>();
        ex.getParameterValidationResults().forEach(r -> r.getResolvableErrors().forEach(e -> fieldErrors.putIfAbsent(
                e instanceof FieldError f ? f.getField() : String.valueOf(r.getMethodParameter().getParameterName()),
                String.valueOf(e.getDefaultMessage()))));
        return invalid(fieldErrors);
    }

    private static ResponseEntity<Map<String, Object>> invalid(Map<String, String> fieldErrors) {
        String message = fieldErrors.isEmpty() ? "Validation failed" : fieldErrors.values().iterator().next();
        return badRequest(message, fieldErrors);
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
