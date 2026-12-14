package com.example.documentservice.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;

/** Phần "registration" (JSON) của POST /api/documents/incoming/register. Số đến do hệ thống cấp. */
public record RegisterIncomingRequest(
        @NotBlank @Size(max = 100) String originalNumber,
        @NotNull Long sendingOrganizationId,
        @NotNull LocalDate receivedDate,
        @NotNull Instant dueAt,
        @NotBlank @Size(max = 2000) String summary,
        @NotNull Long documentTypeId,
        @NotNull Long urgencyId,
        @NotNull Long confidentialityId
) {}
