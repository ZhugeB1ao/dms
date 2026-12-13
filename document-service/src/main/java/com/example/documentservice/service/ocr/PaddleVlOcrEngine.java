package com.example.documentservice.service.ocr;

import com.example.documentservice.config.OcrProperties;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Component
@ConditionalOnProperty(name = "app.ocr.engine", havingValue = "paddle-vl")
public class PaddleVlOcrEngine implements OcrEngine {
    private static final int PDF_RENDER_DPI = 200;

    private final OcrProperties properties;
    private final ObjectMapper mapper;
    private final HttpClient httpClient;

    public PaddleVlOcrEngine(OcrProperties properties) {
        this.properties = properties;
        this.mapper = JsonMapper.builder().build();
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    @Override
    public String extractText(Path file, String mimeType) {
        if (file == null || !Files.isRegularFile(file)) {
            throw new OcrPermanentException("OCR source file does not exist");
        }
        String normalized = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if ("application/pdf".equals(normalized)) {
            return extractPdf(file);
        }
        if (normalized.startsWith("image/")) {
            try {
                byte[] bytes = Files.readAllBytes(file);
                if (bytes.length == 0) {
                    throw new OcrPermanentException("File is empty");
                }
                return MarkdownTableConverter.htmlToMarkdown(callVlm(bytes, normalized));
            } catch (IOException e) {
                throw new OcrPermanentException("Unable to read image file", e);
            }
        }
        throw new OcrPermanentException("Unsupported MIME type for OCR: " + mimeType);
    }

    private String extractPdf(Path file) {
        try (PDDocument doc = Loader.loadPDF(file.toFile())) {
            int totalPages = doc.getNumberOfPages();
            if (totalPages <= 0) {
                throw new OcrPermanentException("PDF contains no pages");
            }
            int limit = Math.min(totalPages, Math.max(1, properties.getMaxPages()));
            PDFRenderer renderer = new PDFRenderer(doc);
            List<String> pages = new ArrayList<>();
            for (int pageIdx = 0; pageIdx < limit; pageIdx++) {
                BufferedImage img = renderer.renderImageWithDPI(pageIdx, PDF_RENDER_DPI, ImageType.RGB);
                ByteArrayOutputStream png = new ByteArrayOutputStream();
                if (!ImageIO.write(img, "png", png)) {
                    throw new OcrPermanentException("Failed to encode rendered PDF page as PNG");
                }
                String pageText = MarkdownTableConverter.htmlToMarkdown(callVlm(png.toByteArray(), "image/png"));
                if (!pageText.isBlank()) {
                    pages.add(pageText.trim());
                }
            }
            return String.join("\n\n", pages);
        } catch (InvalidPasswordException e) {
            throw new OcrPermanentException("PDF is password-protected and cannot be processed", e);
        } catch (IOException e) {
            throw new OcrPermanentException("Corrupted or unreadable PDF file", e);
        }
    }

    private String callVlm(byte[] imageBytes, String imageMime) {
        OcrProperties.PaddleVl cfg = properties.getPaddleVl();
        String baseUrl = cfg.getBaseUrl().endsWith("/")
                ? cfg.getBaseUrl().substring(0, cfg.getBaseUrl().length() - 1)
                : cfg.getBaseUrl();
        String dataUri = "data:" + imageMime + ";base64," + Base64.getEncoder().encodeToString(imageBytes);
        Map<String, Object> payload = Map.of(
                "model", cfg.getModel(),
                "messages", List.of(Map.of(
                        "role", "user",
                        "content", List.of(
                                Map.of("type", "image_url", "image_url", Map.of("url", dataUri)),
                                Map.of("type", "text", "text", "OCR:")))));

        String jsonBody = mapper.writeValueAsString(payload);
        HttpRequest.Builder req = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + "/chat/completions"))
                .timeout(cfg.getTimeout())
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(jsonBody));
        if (cfg.getApiKey() != null && !cfg.getApiKey().isBlank()) {
            req.header("Authorization", "Bearer " + cfg.getApiKey());
        }

        HttpResponse<String> resp;
        try {
            resp = httpClient.send(req.build(), HttpResponse.BodyHandlers.ofString());
        } catch (HttpTimeoutException e) {
            throw new OcrTransientException("PaddleOCR-VL request timed out", e);
        } catch (IOException e) {
            throw new OcrTransientException("PaddleOCR-VL unavailable: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new OcrTransientException("PaddleOCR-VL request interrupted", e);
        }

        int code = resp.statusCode();
        if (code >= 500 || code == 429) {
            throw new OcrTransientException("PaddleOCR-VL returned HTTP " + code);
        }
        if (code >= 400) {
            throw new OcrPermanentException("PaddleOCR-VL rejected file with HTTP " + code);
        }

        try {
            JsonNode root = mapper.readTree(resp.body());
            JsonNode content = root.path("choices").path(0).path("message").path("content");
            if (content.isMissingNode() || content.isNull()) {
                throw new OcrTransientException("PaddleOCR-VL returned unexpected payload");
            }
            return content.asString("");
        } catch (OcrTransientException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new OcrTransientException("Unable to parse PaddleOCR-VL response", e);
        }
    }
}
