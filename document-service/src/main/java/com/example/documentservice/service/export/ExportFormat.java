package com.example.documentservice.service.export;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.Locale;

public enum ExportFormat {
    XLSX("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    PDF("pdf", "application/pdf");

    private final String extension;
    private final String contentType;

    ExportFormat(String extension, String contentType) {
        this.extension = extension;
        this.contentType = contentType;
    }

    public String extension() {
        return extension;
    }

    public String contentType() {
        return contentType;
    }

    public static ExportFormat fromParam(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported export format. Allowed: xlsx, pdf");
        }
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "xlsx" -> XLSX;
            case "pdf" -> PDF;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported export format. Allowed: xlsx, pdf");
        };
    }
}
