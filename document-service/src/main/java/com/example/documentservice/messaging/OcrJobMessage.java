package com.example.documentservice.messaging;

import java.time.Instant;

public record OcrJobMessage(Long attachmentId, Long documentId, Instant queuedAt) {}
