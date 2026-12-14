package com.example.documentservice.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;

/** ai-service gửi danh tính người hỏi và các tệp tìm được; departmentId = 0 nếu không có đơn vị. */
public record ReadableAttachmentsRequest(long userId, @NotBlank String role, long departmentId,
                                         @NotNull @Size(max = 200) List<Long> attachmentIds) {}
