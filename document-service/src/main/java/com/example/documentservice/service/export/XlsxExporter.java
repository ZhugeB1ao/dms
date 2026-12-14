package com.example.documentservice.service.export;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Tạo tệp Excel (.xlsx) chuẩn OOXML thuần JDK (không thêm thư viện ngoài),
 * hỗ trợ đầy đủ Unicode tiếng Việt qua inlineStr và đóng băng dòng tiêu đề.
 */
public final class XlsxExporter {
    private static final int[] COLUMN_WIDTHS = {22, 14, 48, 22, 24, 18};

    private static final String CONTENT_TYPES_XML = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
              <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
              <Default Extension="xml" ContentType="application/xml"/>
              <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
              <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
              <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
            </Types>
            """;

    private static final String RELS_XML = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
            </Relationships>
            """;

    private static final String WORKBOOK_XML = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <sheets>
                <sheet name="Kết quả tra cứu" sheetId="1" r:id="rId1"/>
              </sheets>
            </workbook>
            """;

    private static final String WORKBOOK_RELS_XML = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
              <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
            </Relationships>
            """;

    private static final String STYLES_XML = """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
              <fonts count="2">
                <font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
                <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
              </fonts>
              <fills count="3">
                <fill><patternFill patternType="none"/></fill>
                <fill><patternFill patternType="gray125"/></fill>
                <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill>
              </fills>
              <borders count="2">
                <border><left/><right/><top/><bottom/><diagonal/></border>
                <border>
                  <left style="thin"><color rgb="FFD9E1F2"/></left>
                  <right style="thin"><color rgb="FFD9E1F2"/></right>
                  <top style="thin"><color rgb="FFD9E1F2"/></top>
                  <bottom style="thin"><color rgb="FFD9E1F2"/></bottom>
                  <diagonal/>
                </border>
              </borders>
              <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
              <cellXfs count="3">
                <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
                <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
                  <alignment horizontal="center" vertical="center" wrapText="1"/>
                </xf>
                <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1">
                  <alignment vertical="top" wrapText="1"/>
                </xf>
              </cellXfs>
            </styleSheet>
            """;

    private XlsxExporter() {}

    public static byte[] export(List<ExportRow> rows) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(8192);
        try (ZipOutputStream zip = new ZipOutputStream(out, StandardCharsets.UTF_8)) {
            writeEntry(zip, "[Content_Types].xml", CONTENT_TYPES_XML);
            writeEntry(zip, "_rels/.rels", RELS_XML);
            writeEntry(zip, "xl/workbook.xml", WORKBOOK_XML);
            writeEntry(zip, "xl/_rels/workbook.xml.rels", WORKBOOK_RELS_XML);
            writeEntry(zip, "xl/styles.xml", STYLES_XML);
            writeEntry(zip, "xl/worksheets/sheet1.xml", buildSheetXml(rows));
        } catch (IOException e) {
            throw new UncheckedIOException("Failed to generate XLSX export", e);
        }
        return out.toByteArray();
    }

    private static String buildSheetXml(List<ExportRow> rows) {
        StringBuilder sb = new StringBuilder(1024 + rows.size() * 256);
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>")
          .append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">")
          .append("<sheetViews><sheetView workbookViewId=\"0\">")
          .append("<pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/>")
          .append("</sheetView></sheetViews>")
          .append("<cols>");
        for (int i = 0; i < COLUMN_WIDTHS.length; i++) {
            int col = i + 1;
            sb.append("<col min=\"").append(col).append("\" max=\"").append(col)
              .append("\" width=\"").append(COLUMN_WIDTHS[i]).append("\" customWidth=\"1\"/>");
        }
        sb.append("</cols><sheetData>");

        appendRow(sb, 1, 1, " ht=\"26\" customHeight=\"1\"", ExportRow.HEADERS);
        for (int i = 0; i < rows.size(); i++) {
            appendRow(sb, i + 2, 2, "", rows.get(i).cells());
        }

        sb.append("</sheetData></worksheet>");
        return sb.toString();
    }

    private static void appendRow(StringBuilder sb, int rowNum, int style, String rowAttrs, List<String> cells) {
        sb.append("<row r=\"").append(rowNum).append('"').append(rowAttrs).append('>');
        for (int col = 0; col < cells.size(); col++) {
            char colLetter = (char) ('A' + col);
            sb.append("<c r=\"").append(colLetter).append(rowNum)
              .append("\" s=\"").append(style)
              .append("\" t=\"inlineStr\"><is><t xml:space=\"preserve\">");
            appendXmlEscaped(sb, cells.get(col));
            sb.append("</t></is></c>");
        }
        sb.append("</row>");
    }

    /** Loại bỏ ký tự điều khiển không hợp lệ của XML 1.0 và escape ký tự đặc biệt. */
    private static void appendXmlEscaped(StringBuilder sb, String raw) {
        if (raw == null || raw.isEmpty()) return;
        int i = 0;
        while (i < raw.length()) {
            int cp = raw.codePointAt(i);
            i += Character.charCount(cp);
            if (!isValidXml10CodePoint(cp)) continue;
            switch (cp) {
                case '&' -> sb.append("&amp;");
                case '<' -> sb.append("&lt;");
                case '>' -> sb.append("&gt;");
                case '"' -> sb.append("&quot;");
                case '\'' -> sb.append("&apos;");
                default -> sb.appendCodePoint(cp);
            }
        }
    }

    private static boolean isValidXml10CodePoint(int cp) {
        return cp == 0x9 || cp == 0xA || cp == 0xD
                || (cp >= 0x20 && cp <= 0xD7FF)
                || (cp >= 0xE000 && cp <= 0xFFFD)
                || cp >= 0x10000;
    }

    private static void writeEntry(ZipOutputStream zip, String name, String content) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(content.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
}
