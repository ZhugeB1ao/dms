package com.example.documentservice.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;

/** Các cấp duyệt tuần tự, theo đúng thứ tự trong mảng. */
public record ApprovalFlowRequest(@NotEmpty @Size(max = 10) List<@NotNull ApprovalLevel> levels) {}
