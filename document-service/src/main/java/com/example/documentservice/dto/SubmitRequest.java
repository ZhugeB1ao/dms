package com.example.documentservice.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** approverId: Admin, hoặc Manager của đơn vị ban hành, đang hoạt động. */
public record SubmitRequest(@NotNull Long approverId, @Size(max = 1000) String comment) {}
