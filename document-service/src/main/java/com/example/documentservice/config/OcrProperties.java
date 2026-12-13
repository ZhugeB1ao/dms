package com.example.documentservice.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

@Data
@ConfigurationProperties(prefix = "app.ocr")
public class OcrProperties {
    private long maxFileSizeBytes = 10_485_760L;
    private Duration pendingStaleTimeout = Duration.ofMinutes(10);
    private boolean recoveryEnabled = true;
    private long recoveryIntervalMs = 60_000L;
}
