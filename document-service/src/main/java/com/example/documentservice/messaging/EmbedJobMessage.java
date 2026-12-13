package com.example.documentservice.messaging;

public record EmbedJobMessage(Long attachmentId, Long documentId, String action) {}
