package com.example.documentservice.dto;

public record RecipientRequest(
        Long departmentId,
        Long organizationId,
        Long sendMethodId
) {
}
