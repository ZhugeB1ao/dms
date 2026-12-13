package com.example.documentservice.messaging;

import com.example.documentservice.config.RabbitMQConfig;
import lombok.RequiredArgsConstructor;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class OcrJobPublisher {
    private final RabbitTemplate rabbitTemplate;

    public void publish(OcrJobMessage message) {
        rabbitTemplate.convertAndSend(RabbitMQConfig.OCR_EXCHANGE, RabbitMQConfig.OCR_ROUTING_KEY, message);
    }
}
