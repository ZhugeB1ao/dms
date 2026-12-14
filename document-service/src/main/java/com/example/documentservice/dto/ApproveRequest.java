package com.example.documentservice.dto;

import jakarta.validation.constraints.Size;

/** Ý kiến không bắt buộc; có thể bỏ hẳn body. */
public record ApproveRequest(@Size(max = 1000) String comment) {}
