package com.example.documentservice.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

@Data
@ConfigurationProperties(prefix = "app.ocr")
public class OcrProperties {
    private String engine = "tesseract";
    private long maxFileSizeBytes = 10_485_760L;
    private int maxPages = 50;
    private int renderDpi = 300;
    private Duration processTimeout = Duration.ofSeconds(120);
    private Duration pendingStaleTimeout = Duration.ofMinutes(10);
    private boolean recoveryEnabled = true;
    private long recoveryIntervalMs = 60_000L;
    private int minEmbeddedTextChars = 25;
    private Tesseract tesseract = new Tesseract();
    private PaddleVl paddleVl = new PaddleVl();

    @Data
    public static class Tesseract {
        private String binary = "tesseract";
        private String language = "vie+eng";
        private int psm = 6;
    }

    @Data
    public static class PaddleVl {
        private String baseUrl = "http://localhost:8118/v1";
        private String model = "PaddleOCR-VL-1.5";
        private String apiKey = "EMPTY";
        private Duration timeout = Duration.ofSeconds(120);
    }
}
