package com.example.documentservice.service.ocr;

import com.example.documentservice.config.OcrProperties;
import lombok.RequiredArgsConstructor;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@Component
@ConditionalOnProperty(name = "app.ocr.engine", havingValue = "tesseract", matchIfMissing = true)
@RequiredArgsConstructor
public class TesseractOcrEngine implements OcrEngine {
    private final OcrProperties properties;

    @Override
    public String extractText(Path file, String mimeType) {
        if (file == null || !Files.isRegularFile(file)) {
            throw new OcrPermanentException("OCR source file does not exist");
        }
        try {
            if (Files.size(file) <= 0) {
                throw new OcrPermanentException("File is empty");
            }
        } catch (IOException e) {
            throw new OcrPermanentException("Unable to inspect file size", e);
        }

        String normalized = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if ("application/pdf".equals(normalized)) {
            return extractPdf(file);
        }
        if (normalized.startsWith("image/")) {
            return runTesseract(file).trim();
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
            PDFTextStripper stripper = new PDFTextStripper();
            PDFRenderer renderer = new PDFRenderer(doc);
            List<String> pages = new ArrayList<>();

            for (int pageIdx = 0; pageIdx < limit; pageIdx++) {
                int pageNum = pageIdx + 1;
                stripper.setStartPage(pageNum);
                stripper.setEndPage(pageNum);
                String embedded = stripper.getText(doc);
                if (countNonWhitespace(embedded) >= properties.getMinEmbeddedTextChars()) {
                    pages.add(embedded.trim());
                    continue;
                }
                Path pagePng = Files.createTempFile("ocr-page-", ".png");
                try {
                    BufferedImage image = renderer.renderImageWithDPI(
                            pageIdx, properties.getRenderDpi(), ImageType.GRAY);
                    if (!ImageIO.write(image, "png", pagePng.toFile())) {
                        throw new OcrPermanentException("Failed to encode rendered PDF page as PNG");
                    }
                    String text = runTesseract(pagePng).trim();
                    if (!text.isEmpty()) {
                        pages.add(text);
                    }
                } finally {
                    Files.deleteIfExists(pagePng);
                }
            }
            return String.join("\n\n", pages);
        } catch (InvalidPasswordException e) {
            throw new OcrPermanentException("PDF is password-protected and cannot be processed", e);
        } catch (IOException e) {
            throw new OcrPermanentException("Corrupted or unreadable PDF file", e);
        }
    }

    protected String runTesseract(Path imagePath) {
        OcrProperties.Tesseract cfg = properties.getTesseract();
        ProcessBuilder pb = new ProcessBuilder(
                cfg.getBinary(),
                imagePath.toString(),
                "stdout",
                "-l", cfg.getLanguage(),
                "--psm", String.valueOf(cfg.getPsm()));

        Process process;
        try {
            process = pb.start();
        } catch (IOException e) {
            throw new OcrPermanentException("OCR engine unavailable: " + e.getMessage(), e);
        }

        CompletableFuture<String> stdoutFuture = CompletableFuture.supplyAsync(() -> readStream(process.getInputStream()));
        CompletableFuture<String> stderrFuture = CompletableFuture.supplyAsync(() -> readStream(process.getErrorStream()));
        try {
            long timeoutMs = Math.max(1_000L, properties.getProcessTimeout().toMillis());
            boolean finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new OcrPermanentException("OCR process timed out");
            }
            String stdout = stdoutFuture.join();
            String stderr = stderrFuture.join();
            int exit = process.exitValue();
            if (exit != 0) {
                String reason = stderr.isBlank() ? ("exit code " + exit) : truncate(stderr.trim(), 300);
                throw new OcrPermanentException("OCR failed: " + reason);
            }
            return stdout;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
            throw new OcrPermanentException("OCR execution interrupted", e);
        }
    }

    private static String readStream(InputStream in) {
        try (in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            in.transferTo(out);
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            return "";
        }
    }

    private static int countNonWhitespace(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        int count = 0;
        for (int i = 0; i < text.length(); i++) {
            if (!Character.isWhitespace(text.charAt(i))) {
                count++;
            }
        }
        return count;
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }
}
