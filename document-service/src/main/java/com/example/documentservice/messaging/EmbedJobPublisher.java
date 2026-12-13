package com.example.documentservice.messaging;

import com.example.documentservice.config.RabbitMQConfig;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
public class EmbedJobPublisher {
    private static final String ACTION_UPSERT = "UPSERT";
    private static final String ACTION_DELETE = "DELETE";

    private final RabbitTemplate rabbitTemplate;

    public void publishUpsert(long attachmentId, long documentId) {
        sendBestEffort(new EmbedJobMessage(attachmentId, documentId, ACTION_UPSERT));
    }

    public void publishDelete(Long attachmentId, long documentId) {
        sendBestEffort(new EmbedJobMessage(attachmentId, documentId, ACTION_DELETE));
    }

    private void sendBestEffort(EmbedJobMessage message) {
        try {
            rabbitTemplate.convertAndSend(RabbitMQConfig.EMBED_EXCHANGE, RabbitMQConfig.EMBED_ROUTING_KEY, message);
        } catch (RuntimeException e) {
            log.warn("Best-effort embed job publish failed for {} (DMS/OCR unaffected): {}", message, e.getMessage());
        }
    }
}
