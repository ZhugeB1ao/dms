package com.example.documentservice.messaging;

import com.example.documentservice.config.RabbitMQConfig;
import com.example.documentservice.service.OcrApiService;
import lombok.RequiredArgsConstructor;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class OcrDeadLetterListener {
    private final OcrApiService ocrApiService;

    @RabbitListener(queues = RabbitMQConfig.OCR_DEAD_QUEUE, containerFactory = "deadLetterListenerContainerFactory")
    public void onDeadLetter(OcrJobMessage message) {
        ocrApiService.markDeadLetterFailed(message);
    }
}
