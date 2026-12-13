package com.example.documentservice.messaging;

import com.example.documentservice.config.RabbitMQConfig;
import com.example.documentservice.service.OcrProcessingService;
import lombok.RequiredArgsConstructor;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class OcrJobListener {
    private final OcrProcessingService processingService;

    @RabbitListener(queues = RabbitMQConfig.OCR_QUEUE, containerFactory = "ocrListenerContainerFactory")
    public void onOcrJob(OcrJobMessage message) {
        processingService.processJob(message);
    }

    @RabbitListener(queues = RabbitMQConfig.OCR_DEAD_QUEUE, containerFactory = "deadLetterListenerContainerFactory")
    public void onDeadLetter(OcrJobMessage message) {
        processingService.handleDeadLetter(message);
    }
}
