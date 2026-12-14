package com.example.documentservice.dto;

import java.util.List;

/** required = false: loại văn bản đã cấu hình cấp duyệt, trình thẳng không cần chọn người. */
public record ReviewersResponse(boolean required, List<AssigneeResponse> reviewers) {}
