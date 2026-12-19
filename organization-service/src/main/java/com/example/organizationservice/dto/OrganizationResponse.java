package com.example.organizationservice.dto;

import com.example.organizationservice.entity.Organization;

public record OrganizationResponse(Long id, String name, String address, String email, boolean isActive) {
    public static OrganizationResponse fromEntity(Organization org) {
        return new OrganizationResponse(
                org.getId(),
                org.getName(),
                org.getAddress(),
                org.getEmail(),
                org.isActive()
        );
    }
}
