package com.example.documentservice.config;

import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

import java.util.LinkedHashMap;
import java.util.Map;

@RestControllerAdvice
public class AttachmentExceptionHandler {

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> handleMaxUploadSizeExceeded(MaxUploadSizeExceededException ex) {
        HttpStatus status = HttpStatus.CONTENT_TOO_LARGE;
        return ResponseEntity.status(status).body(Map.of(
                "status", status.value(),
                "error", status.getReasonPhrase(),
                "message", "Uploaded file exceeds maximum allowed upload size"
        ));
    }

    @ExceptionHandler(FieldConflictException.class)
    public ResponseEntity<Map<String, Object>> handleFieldConflict(FieldConflictException ex) {
        return fieldErrorResponse(HttpStatus.CONFLICT, ex.getMessage(), ex.getFieldErrors());
    }

    @ExceptionHandler(FieldValidationException.class)
    public ResponseEntity<Map<String, Object>> handleFieldValidation(FieldValidationException ex) {
        return fieldErrorResponse(HttpStatus.BAD_REQUEST, ex.getMessage(), ex.getFieldErrors());
    }

    private static ResponseEntity<Map<String, Object>> fieldErrorResponse(
            HttpStatus status, String rawMessage, Map<String, String> fieldErrors) {
        String message = rawMessage == null ? status.getReasonPhrase() : rawMessage;
        return ResponseEntity.status(status).body(Map.of(
                "status", status.value(),
                "error", status.getReasonPhrase(),
                "message", message,
                "fieldErrors", fieldErrors
        ));
    }

    /** Sai kiểu trên đường dẫn/tham số, JSON hỏng: mặc định của Spring trả cả tên lớp Java. */
    @ExceptionHandler({MethodArgumentTypeMismatchException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Map<String, Object>> handleMalformedRequest(Exception ex) {
        HttpStatus status = HttpStatus.BAD_REQUEST;
        return ResponseEntity.status(status).body(Map.of(
                "status", status.value(),
                "error", status.getReasonPhrase(),
                "message", "Malformed request: check parameter types and the JSON body"));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleMethodArgumentNotValid(MethodArgumentNotValidException ex) {
        Map<String, String> fieldErrors = new LinkedHashMap<>();
        for (FieldError err : ex.getBindingResult().getFieldErrors()) {
            // Lỗi ép kiểu (status=abc, ngày sai) có thông điệp mặc định chứa tên lớp Java
            String msg = err.isBindingFailure() || err.getDefaultMessage() == null ? "Invalid value" : err.getDefaultMessage();
            fieldErrors.putIfAbsent(err.getField(), msg);
        }
        return invalid(fieldErrors);
    }

    /** Method có ràng buộc trên tham số (page, size) thì Spring ném loại này, kể cả cho lỗi trong object @Valid. */
    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<Map<String, Object>> handleMethodValidation(HandlerMethodValidationException ex) {
        Map<String, String> fieldErrors = new LinkedHashMap<>();
        for (var result : ex.getParameterValidationResults()) {
            for (var err : result.getResolvableErrors()) {
                String field = err instanceof FieldError f ? f.getField() : result.getMethodParameter().getParameterName();
                fieldErrors.putIfAbsent(String.valueOf(field), err.getDefaultMessage() == null ? "Invalid value" : err.getDefaultMessage());
            }
        }
        return invalid(fieldErrors);
    }

    private static ResponseEntity<Map<String, Object>> invalid(Map<String, String> fieldErrors) {
        String message = fieldErrors.isEmpty() ? "Validation failed" : fieldErrors.values().iterator().next();
        HttpStatus status = HttpStatus.BAD_REQUEST;
        return ResponseEntity.status(status).body(Map.of(
                "status", status.value(),
                "error", status.getReasonPhrase(),
                "message", message,
                "fieldErrors", fieldErrors
        ));
    }
}
