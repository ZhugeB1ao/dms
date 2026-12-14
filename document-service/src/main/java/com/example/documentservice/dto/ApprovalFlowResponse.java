package com.example.documentservice.dto;

import java.util.List;

/** levels rỗng: loại này dùng quy trình một cấp (người trình chọn approverId). */
public record ApprovalFlowResponse(long docTypeId, List<ApprovalLevel> levels) {}
