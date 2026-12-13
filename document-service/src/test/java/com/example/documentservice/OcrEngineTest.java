package com.example.documentservice;

import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.service.ocr.MarkdownTableConverter;
import com.example.documentservice.service.ocr.OcrPermanentException;
import com.example.documentservice.service.ocr.OcrTransientException;
import com.example.documentservice.service.ocr.PaddleVlOcrEngine;
import com.example.documentservice.service.ocr.TesseractOcrEngine;
import com.sun.net.httpserver.HttpServer;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OcrEngineTest {

    @TempDir
    Path tempDir;

    @Test
    void markdownTableConverter_convertsHtmlTableWithColspanAndPreservesProse() {
        String raw = """
                <div>Heading</div>
                <table>
                  <tr><th colspan="2">Summary Table</th></tr>
                  <tr><td>Code | Ref</td><td>Approved</td></tr>
                </table>
                <img src="ignored.png" />
                Footer note
                """;
        String md = MarkdownTableConverter.htmlToMarkdown(raw);
        assertThat(md).contains("Heading");
        assertThat(md).contains("| Summary Table |  |");
        assertThat(md).contains("| --- | --- |");
        assertThat(md).contains("| Code / Ref | Approved |");
        assertThat(md).doesNotContain("<img");
        assertThat(md).contains("Footer note");
    }

    @Test
    void tesseractEngine_extractsEmbeddedPdfTextWithoutCallingBinary_andFallsBackOnScannedPage() throws Exception {
        Path digitalPdf = tempDir.resolve("digital.pdf");
        createTextPdf(digitalPdf, "Document number 123/QD-HSU regarding official archive procedure.");

        AtomicInteger cliCalls = new AtomicInteger();
        OcrProperties props = new OcrProperties();
        props.setMinEmbeddedTextChars(20);
        TesseractOcrEngine engine = new TesseractOcrEngine(props) {
            @Override
            protected String runTesseract(Path imagePath) {
                cliCalls.incrementAndGet();
                return "SCANNED TEXT FALLBACK";
            }
        };

        String extracted = engine.extractText(digitalPdf, "application/pdf");
        assertThat(extracted).contains("123/QD-HSU");
        assertThat(cliCalls.get()).isZero();

        Path scannedPdf = tempDir.resolve("blank.pdf");
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            doc.save(scannedPdf.toFile());
        }
        String scannedText = engine.extractText(scannedPdf, "application/pdf");
        assertThat(scannedText).isEqualTo("SCANNED TEXT FALLBACK");
        assertThat(cliCalls.get()).isEqualTo(1);
    }

    @Test
    void tesseractEngine_rejectsCorruptedPdfAsPermanentFailure() throws Exception {
        Path corrupt = tempDir.resolve("corrupt.pdf");
        Files.writeString(corrupt, "%PDF-1.4\nnot a real pdf body");

        TesseractOcrEngine engine = new TesseractOcrEngine(new OcrProperties());
        assertThatThrownBy(() -> engine.extractText(corrupt, "application/pdf"))
                .isInstanceOf(OcrPermanentException.class);
    }

    @Test
    void paddleVlEngine_parsesVlmResponseAndMapsHttpErrors() throws Exception {
        AtomicInteger status = new AtomicInteger(200);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            byte[] respBody;
            int code = status.get();
            if (code == 200) {
                respBody = """
                        {"choices":[{"message":{"content":"Header<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>"}}]}
                        """.getBytes(StandardCharsets.UTF_8);
            } else {
                respBody = "error".getBytes(StandardCharsets.UTF_8);
            }
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(code, respBody.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(respBody);
            }
        });
        server.start();
        try {
            OcrProperties props = new OcrProperties();
            props.setEngine("paddle-vl");
            props.getPaddleVl().setBaseUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/v1");
            PaddleVlOcrEngine engine = new PaddleVlOcrEngine(props);

            Path img = tempDir.resolve("scan.png");
            Files.write(img, new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47});

            String ok = engine.extractText(img, "image/png");
            assertThat(ok).contains("Header").contains("| A | B |").contains("| 1 | 2 |");

            status.set(503);
            assertThatThrownBy(() -> engine.extractText(img, "image/png"))
                    .isInstanceOf(OcrTransientException.class);

            status.set(400);
            assertThatThrownBy(() -> engine.extractText(img, "image/png"))
                    .isInstanceOf(OcrPermanentException.class);
        } finally {
            server.stop(0);
        }
    }

    private static void createTextPdf(Path target, String text) throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                cs.newLineAtOffset(50, 700);
                cs.showText(text);
                cs.endText();
            }
            doc.save(target.toFile());
        }
    }
}
