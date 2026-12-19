package com.example.departmentservice.dto;

import java.util.List;

public record DepartmentTreeResponse(
        Long id,
        String code,
        String name,
        Long parentId,
        boolean isActive,
        List<DepartmentTreeResponse> children
) {}
