package com.example.documentservice.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Lý do bắt buộc khi từ chối hoặc thu hồi. */
public record ReasonRequest(@NotBlank @Size(max = 1000) String reason) {}
