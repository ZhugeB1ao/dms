package com.example.documentservice.dto;

public record DocumentLinkRequest(
        Long targetDocumentId,
        String linkType
) {
}
