package com.example.documentservice.service.export;

import com.lowagie.text.Document;
import com.lowagie.text.DocumentException;
import com.lowagie.text.Element;
import com.lowagie.text.Font;
import com.lowagie.text.PageSize;
import com.lowagie.text.Paragraph;
import com.lowagie.text.Phrase;
import com.lowagie.text.pdf.BaseFont;
import com.lowagie.text.pdf.PdfPCell;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfWriter;
import org.springframework.core.io.ClassPathResource;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;

/**
 * Tạo tệp PDF khổ A4 ngang bằng OpenPDF, nhúng font DejaVuSans để hiển thị đầy đủ dấu tiếng Việt
 * và lặp lại dòng tiêu đề khi bảng dài nhiều trang.
 */
public final class PdfExporter {
    private static final byte[] REGULAR_FONT_BYTES = loadResource("fonts/DejaVuSans.ttf");
    private static final byte[] BOLD_FONT_BYTES = loadResource("fonts/DejaVuSans-Bold.ttf");

    private static final Color BRAND_NAVY = new Color(0x1F, 0x4E, 0x78);
    private static final Color SUBTITLE_GRAY = new Color(0x59, 0x59, 0x59);
    private static final Color ROW_ALT_BG = new Color(0xF4, 0xF7, 0xFA);
    private static final Color BORDER_LIGHT = new Color(0xD9, 0xE1, 0xF2);
    private static final Color TEXT_DARK = new Color(0x1F, 0x29, 0x37);

    private static final float[] COLUMN_WIDTHS = {1.5f, 1.0f, 3.6f, 1.5f, 1.8f, 1.3f};
    private static final DateTimeFormatter TIMESTAMP_FMT = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm");

    private PdfExporter() {}

    public static byte[] export(List<ExportRow> rows, ZonedDateTime exportedAt) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(16384);
        Document pdf = new Document(PageSize.A4.rotate(), 28, 28, 28, 28);
        try {
            PdfWriter.getInstance(pdf, out);
            pdf.open();

            // cached=false vì mỗi luồng xuất cần một instance BaseFont độc lập cho font subset đang tạo
            BaseFont regularBase = BaseFont.createFont(
                    "DejaVuSans.ttf", BaseFont.IDENTITY_H, BaseFont.EMBEDDED, false, REGULAR_FONT_BYTES, null);
            BaseFont boldBase = BaseFont.createFont(
                    "DejaVuSans-Bold.ttf", BaseFont.IDENTITY_H, BaseFont.EMBEDDED, false, BOLD_FONT_BYTES, null);

            Font titleFont = new Font(boldBase, 14f, Font.NORMAL, BRAND_NAVY);
            Font subtitleFont = new Font(regularBase, 9f, Font.NORMAL, SUBTITLE_GRAY);
            Font headerFont = new Font(boldBase, 9.5f, Font.NORMAL, Color.WHITE);
            Font bodyFont = new Font(regularBase, 9f, Font.NORMAL, TEXT_DARK);

            Paragraph title = new Paragraph("DANH SÁCH KẾT QUẢ TRA CỨU VĂN BẢN", titleFont);
            title.setSpacingAfter(4f);
            pdf.add(title);

            Paragraph subtitle = new Paragraph(
                    String.format("Ngày xuất: %s — Tổng số: %d văn bản", TIMESTAMP_FMT.format(exportedAt), rows.size()),
                    subtitleFont);
            subtitle.setSpacingAfter(10f);
            pdf.add(subtitle);

            PdfPTable table = new PdfPTable(ExportRow.HEADERS.size());
            table.setWidthPercentage(100);
            table.setWidths(COLUMN_WIDTHS);
            table.setHeaderRows(1);

            for (String header : ExportRow.HEADERS) {
                PdfPCell cell = new PdfPCell(new Phrase(header, headerFont));
                cell.setBackgroundColor(BRAND_NAVY);
                cell.setBorderColor(BRAND_NAVY);
                cell.setHorizontalAlignment(Element.ALIGN_CENTER);
                cell.setVerticalAlignment(Element.ALIGN_MIDDLE);
                cell.setPadding(6f);
                table.addCell(cell);
            }

            if (rows.isEmpty()) {
                PdfPCell empty = new PdfPCell(new Phrase("Không có văn bản phù hợp.", subtitleFont));
                empty.setColspan(ExportRow.HEADERS.size());
                empty.setHorizontalAlignment(Element.ALIGN_CENTER);
                empty.setBorderColor(BORDER_LIGHT);
                empty.setPadding(10f);
                table.addCell(empty);
            } else {
                for (int i = 0; i < rows.size(); i++) {
                    Color rowBg = (i % 2 == 1) ? ROW_ALT_BG : Color.WHITE;
                    for (String value : rows.get(i).cells()) {
                        PdfPCell cell = new PdfPCell(new Phrase(value == null ? "" : value, bodyFont));
                        cell.setBackgroundColor(rowBg);
                        cell.setBorderColor(BORDER_LIGHT);
                        cell.setVerticalAlignment(Element.ALIGN_TOP);
                        cell.setPadding(5f);
                        table.addCell(cell);
                    }
                }
            }

            pdf.add(table);
        } catch (DocumentException | IOException e) {
            throw new IllegalStateException("Failed to generate PDF export", e);
        } finally {
            if (pdf.isOpen()) {
                pdf.close();
            }
        }
        return out.toByteArray();
    }

    private static byte[] loadResource(String path) {
        try (InputStream in = new ClassPathResource(path).getInputStream()) {
            return in.readAllBytes();
        } catch (IOException e) {
            throw new ExceptionInInitializerError(e);
        }
    }
}
