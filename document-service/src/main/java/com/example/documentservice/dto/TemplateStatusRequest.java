package com.example.documentservice.dto;

import jakarta.validation.constraints.NotNull;

public record TemplateStatusRequest(@NotNull Boolean active) {}
