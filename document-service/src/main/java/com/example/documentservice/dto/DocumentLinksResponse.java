package com.example.documentservice.dto;

import java.util.List;

public record DocumentLinksResponse(
        List<DocumentReplyLinkResponse> repliedTo,
        List<DocumentReplyLinkResponse> repliedBy
) {
}
