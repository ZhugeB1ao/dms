package com.example.documentservice.dto;

import com.example.documentservice.entity.DocumentDirection;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** Phần "template" (JSON) khi tạo hoặc sửa mẫu: tên, loại văn bản và thuộc tính mặc định của bản thảo. */
public record TemplateRequest(
        @NotBlank @Size(max = 255) String name,
        @NotNull Long docTypeId,
        @NotNull DocumentDirection direction,
        @NotBlank @Size(max = 2000) String summary,
        @NotNull Long urgencyId,
        @NotNull Long confidentialityId
) {
    public DocumentRequest toDraft() {
        return new DocumentRequest(direction, docTypeId, summary.trim(), urgencyId, confidentialityId, null, null, null, null, null);
    }
}
