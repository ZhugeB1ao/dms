package com.example.documentservice.dto;

public record AttachmentImageResponse(
        int imageNo,
        int pageNo,
        long fileSize,
        String url,
        String downloadUrl
) {}
