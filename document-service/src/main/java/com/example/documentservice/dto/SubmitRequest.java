package com.example.documentservice.dto;

import jakarta.validation.constraints.Size;

/**
 * approverId: Admin, hoặc Manager của đơn vị ban hành, đang hoạt động. Bắt buộc với loại văn bản chưa cấu hình duyệt nhiều cấp;
 * loại đã cấu hình thì bỏ qua.
 */
public record SubmitRequest(Long approverId, @Size(max = 1000) String comment) {}
