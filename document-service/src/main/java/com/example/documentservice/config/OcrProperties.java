package com.example.documentservice.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

@Data
@ConfigurationProperties(prefix = "app.ocr")
public class OcrProperties {
    private long maxFileSizeBytes = 10_485_760L;
    // shortcut: hàng đợi tồn quá 6 giờ thì job cuối vẫn bị đánh hỏng; khi đó cho worker báo còn sống trong lúc chạy
    private Duration pendingStaleTimeout = Duration.ofHours(6);
    private boolean recoveryEnabled = true;
    private long recoveryIntervalMs = 60_000L;
}
