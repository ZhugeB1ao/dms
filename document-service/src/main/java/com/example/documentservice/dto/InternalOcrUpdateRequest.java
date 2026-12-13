package com.example.documentservice.dto;

import jakarta.validation.constraints.NotBlank;

import java.time.Instant;

public record InternalOcrUpdateRequest(
        @NotBlank String status,
        String ocrText,
        String ocrError,
        Instant queuedAt
) {}
