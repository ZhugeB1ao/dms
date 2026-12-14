package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentLinkRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.lowagie.text.pdf.PdfReader;
import com.lowagie.text.pdf.parser.PdfTextExtractor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class DocumentExportIntegrationTest {
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired DocumentRecipientRepository recipients;
    @Autowired DocumentLinkRepository links;
    @Autowired JdbcTemplate jdbc;
    @Value("${export.max-rows}") int configuredMaxRows;

    @MockitoBean CatalogClient catalog;
    @MockitoBean DepartmentClient departments;

    @BeforeEach
    void reset() {
        links.deleteAll();
        recipients.deleteAll();
        jdbc.update("delete from assignments");
        attachments.deleteAll();
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");

        when(catalog.activeNames(CatalogClient.Type.DOC_TYPE)).thenReturn(Map.of(
                1L, "Quyết định",
                2L, "Công văn",
                3L, "Báo cáo"
        ));
        when(departments.activeNames()).thenReturn(Map.of(
                1L, "Phòng Hành chính",
                2L, "Phòng Kế hoạch"
        ));

        saveDoc(DocumentDirection.OUTGOING, 1L, 1L, 10L, DocumentStatus.PUBLISHED,
                "Quyết định khen thưởng ĐÀO TẠO 100%", d -> {
                    d.setDocNumber("15/2026/QĐ");
                    d.setIssueDate(LocalDate.of(2026, 3, 10));
                });

        saveDoc(DocumentDirection.INCOMING, 2L, 1L, 30L, DocumentStatus.ASSIGNED,
                "Công văn đề nghị phối hợp", d -> {
                    d.setIncomingNumber("4/2026");
                    d.setOriginalNumber("77/SGD_VP");
                    d.setReceivedDate(LocalDate.of(2026, 5, 20));
                    d.setSender("Sở Giáo dục");
                });

        saveDoc(DocumentDirection.INCOMING, 2L, 1L, 30L, DocumentStatus.NEW,
                "Thông báo khẩn", d -> {
                    d.setOriginalNumber("88/UBND");
                    d.setReceivedDate(LocalDate.of(2026, 5, 21));
                    d.setSender("UBND TP");
                });

        Document report = saveDoc(DocumentDirection.OUTGOING, 3L, 2L, 20L, DocumentStatus.PENDING_PUBLICATION,
                "Báo cáo tài chính <2026> & 'phụ lục'", d -> {});
        attachments.save(Attachment.builder()
                .documentId(report.getId())
                .fileGroupId(UUID.randomUUID().toString())
                .fileName("scan.pdf")
                .bucket("b")
                .storageKey("k-" + UUID.randomUUID())
                .mimeType("application/pdf")
                .fileSize(100L)
                .uploadedBy(20L)
                .ocrStatus(OcrStatus.DONE)
                .ocrText("Kinh phí nghiên cứu khoa học")
                .ocrSearch("kinh phi nghien cuu khoa hoc")
                .build());
    }

    private Document saveDoc(DocumentDirection dir, long docTypeId, long deptId, long ownerId,
                             DocumentStatus status, String summary, Consumer<Document> customizer) {
        Document doc = Document.builder()
                .direction(dir)
                .docTypeId(docTypeId)
                .departmentId(deptId)
                .ownerId(ownerId)
                .urgencyId(2L)
                .confidentialityId(3L)
                .status(status)
                .summary(summary)
                .build();
        customizer.accept(doc);
        return documents.save(doc);
    }

    private static MockHttpServletRequestBuilder as(long userId, String role, long deptId, String... params) {
        var req = get("/api/documents/export")
                .header("X-User-Id", userId)
                .header("X-User-Role", role)
                .header("X-Department-Id", deptId);
        for (int i = 0; i < params.length; i += 2) {
            req.param(params[i], params[i + 1]);
        }
        return req;
    }

    @Test
    void exportXlsx_appliesFilters_resolvesNames_andProducesValidOoxml() throws Exception {
        assertThat(configuredMaxRows).isEqualTo(5000);

        MvcResult result = mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx"))
                .andExpect(status().isOk())
                .andReturn();

        assertThat(result.getResponse().getContentType())
                .startsWith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        assertThat(result.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION))
                .contains("attachment")
                .contains("danh-sach-van-ban-")
                .contains(".xlsx");
        assertThat(result.getResponse().getHeader(HttpHeaders.CACHE_CONTROL))
                .contains("no-store");

        Map<String, byte[]> entries = unzip(result.getResponse().getContentAsByteArray());
        assertThat(entries.keySet()).contains(
                "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
                "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml");

        List<List<String>> rows = readXlsxRows(entries.get("xl/worksheets/sheet1.xml"));
        String todayVn = DateTimeFormatter.ofPattern("dd/MM/yyyy").format(LocalDate.now(VN_ZONE));
        assertThat(rows).hasSize(5);
        assertThat(rows.get(0)).containsExactly(
                "Số hiệu / Số đến", "Ngày", "Trích yếu", "Loại văn bản", "Phòng ban", "Trạng thái");
        assertThat(rows.get(1)).containsExactly(
                "", todayVn, "Báo cáo tài chính <2026> & 'phụ lục'", "Báo cáo", "Phòng Kế hoạch", "Chờ công bố");
        assertThat(rows.get(2)).containsExactly(
                "88/UBND", "21/05/2026", "Thông báo khẩn", "Công văn", "Phòng Hành chính", "Mới tiếp nhận");
        assertThat(rows.get(3)).containsExactly(
                "4/2026", "20/05/2026", "Công văn đề nghị phối hợp", "Công văn", "Phòng Hành chính", "Đã giao xử lý");
        assertThat(rows.get(4)).containsExactly(
                "15/2026/QĐ", "10/03/2026", "Quyết định khen thưởng ĐÀO TẠO 100%", "Quyết định", "Phòng Hành chính", "Đã công bố");

        // Kết hợp lọc từ khóa OCR + khoảng ngày
        byte[] ocrFiltered = mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx", "keyword", "nghien cuu"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<List<String>> ocrRows = readXlsxRows(unzip(ocrFiltered).get("xl/worksheets/sheet1.xml"));
        assertThat(ocrRows).hasSize(2);
        assertThat(ocrRows.get(1).get(2)).contains("Báo cáo tài chính");

        byte[] dateFiltered = mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx",
                        "direction", "OUTGOING", "fromDate", "2026-03-01", "toDate", "2026-03-31"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<List<String>> dateRows = readXlsxRows(unzip(dateFiltered).get("xl/worksheets/sheet1.xml"));
        assertThat(dateRows).hasSize(2);
        assertThat(dateRows.get(1).get(0)).isEqualTo("15/2026/QĐ");
    }

    @Test
    void exportPdf_rendersVietnameseText_withSameSixColumns() throws Exception {
        MvcResult result = mvc.perform(as(1L, "ADMIN", 9L, "format", "PDF"))
                .andExpect(status().isOk())
                .andReturn();

        assertThat(result.getResponse().getContentType()).isEqualTo("application/pdf");
        assertThat(result.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION))
                .contains("attachment")
                .contains("danh-sach-van-ban-")
                .contains(".pdf");

        byte[] bytes = result.getResponse().getContentAsByteArray();
        assertThat(new String(bytes, 0, 5, StandardCharsets.US_ASCII)).isEqualTo("%PDF-");

        String extracted = extractPdfText(bytes);
        assertThat(extracted)
                .contains("DANH SÁCH KẾT QUẢ TRA CỨU VĂN BẢN")
                .contains("Số hiệu / Số đến")
                .contains("Ngày")
                .contains("Trích yếu")
                .contains("Loại văn bản")
                .contains("Phòng ban")
                .contains("Trạng thái")
                .contains("15/2026/QĐ")
                .contains("10/03/2026")
                .contains("Quyết định khen thưởng ĐÀO TẠO 100%")
                .contains("Phòng Hành chính")
                .contains("Đã công bố")
                .contains("4/2026")
                .contains("Công văn đề nghị phối hợp")
                .contains("Phòng Kế hoạch");
    }

    @Test
    void export_enforcesCallerVisibility_andRejectsUnauthenticated() throws Exception {
        mvc.perform(get("/api/documents/export").param("format", "xlsx"))
                .andExpect(status().isUnauthorized());

        saveDoc(DocumentDirection.OUTGOING, 1L, 1L, 10L, DocumentStatus.DRAFT, "Bản thảo riêng của 10", d -> {});
        saveDoc(DocumentDirection.OUTGOING, 1L, 2L, 20L, DocumentStatus.PUBLISHED, "Văn bản phòng 2", d -> {
            d.setDocNumber("99/2026/QĐ");
        });

        // Đồng nghiệp cùng phòng 1 (id=11) không thấy DRAFT của 10 và không thấy văn bản phòng 2; cũng không thấy công văn đến chưa giao mình
        byte[] colleagueXlsx = mvc.perform(as(11L, "EMPLOYEE", 1L, "format", "xlsx"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<List<String>> colleagueRows = readXlsxRows(unzip(colleagueXlsx).get("xl/worksheets/sheet1.xml"));
        assertThat(colleagueRows).hasSize(2);
        assertThat(colleagueRows.get(1).get(2)).isEqualTo("Quyết định khen thưởng ĐÀO TẠO 100%");

        byte[] colleaguePdf = mvc.perform(as(11L, "EMPLOYEE", 1L, "format", "pdf"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(extractPdfText(colleaguePdf))
                .contains("Quyết định khen thưởng ĐÀO TẠO 100%")
                .doesNotContain("Bản thảo riêng của 10")
                .doesNotContain("Văn bản phòng 2");

        // Owner (id=10) thấy DRAFT của mình
        byte[] ownerXlsx = mvc.perform(as(10L, "EMPLOYEE", 1L, "format", "xlsx", "status", "DRAFT"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<List<String>> ownerDraftRows = readXlsxRows(unzip(ownerXlsx).get("xl/worksheets/sheet1.xml"));
        assertThat(ownerDraftRows).hasSize(2);
        assertThat(ownerDraftRows.get(1).get(2)).isEqualTo("Bản thảo riêng của 10");
        assertThat(ownerDraftRows.get(1).get(5)).isEqualTo("Bản thảo");

        // Manager phòng 1 thấy công văn đến của phòng 1 nhưng không thấy phòng 2 và không thấy DRAFT của nhân viên
        byte[] mgrXlsx = mvc.perform(as(30L, "MANAGER", 1L, "format", "xlsx"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<String> mgrSummaries = readXlsxRows(unzip(mgrXlsx).get("xl/worksheets/sheet1.xml"))
                .stream().skip(1).map(r -> r.get(2)).toList();
        assertThat(mgrSummaries).containsExactlyInAnyOrder(
                "Thông báo khẩn", "Công văn đề nghị phối hợp", "Quyết định khen thưởng ĐÀO TẠO 100%");
    }

    @Test
    void export_handlesEmptyResult_invalidFormat_andCatalogFallback() throws Exception {
        byte[] emptyXlsx = mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx", "keyword", "khong-co-ket-qua-xyz"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(readXlsxRows(unzip(emptyXlsx).get("xl/worksheets/sheet1.xml"))).hasSize(1);

        byte[] emptyPdf = mvc.perform(as(1L, "ADMIN", 9L, "format", "pdf", "keyword", "khong-co-ket-qua-xyz"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(extractPdfText(emptyPdf)).contains("Không có văn bản phù hợp.");

        mvc.perform(as(1L, "ADMIN", 9L, "format", "csv")).andExpect(status().isBadRequest());
        mvc.perform(as(1L, "ADMIN", 9L)).andExpect(status().isBadRequest());
        mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx", "sort", "ownerId")).andExpect(status().isBadRequest());

        when(catalog.activeNames(CatalogClient.Type.DOC_TYPE))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Category service unavailable"));
        when(departments.activeNames())
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Department service unavailable"));

        byte[] fallbackXlsx = mvc.perform(as(1L, "ADMIN", 9L, "format", "xlsx", "keyword", "khen thuong"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        List<List<String>> fallbackRows = readXlsxRows(unzip(fallbackXlsx).get("xl/worksheets/sheet1.xml"));
        assertThat(fallbackRows.get(1).get(3)).isEqualTo("#1");
        assertThat(fallbackRows.get(1).get(4)).isEqualTo("#1");

        mvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/documents/export'].get.tags[0]").value("Documents"))
                .andExpect(jsonPath("$.paths['/api/documents/export'].get.parameters[?(@.name=='caller')]").isEmpty());
    }

    private static Map<String, byte[]> unzip(byte[] data) throws Exception {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(data), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), zis.readAllBytes());
            }
        }
        return entries;
    }

    private static List<List<String>> readXlsxRows(byte[] sheetXml) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        org.w3c.dom.Document xml = factory.newDocumentBuilder().parse(new ByteArrayInputStream(sheetXml));
        NodeList rowNodes = xml.getElementsByTagName("row");
        List<List<String>> rows = new ArrayList<>();
        for (int r = 0; r < rowNodes.getLength(); r++) {
            Element rowEl = (Element) rowNodes.item(r);
            NodeList cellNodes = rowEl.getElementsByTagName("c");
            List<String> rowValues = new ArrayList<>();
            for (int c = 0; c < cellNodes.getLength(); c++) {
                Element cellEl = (Element) cellNodes.item(c);
                NodeList textNodes = cellEl.getElementsByTagName("t");
                rowValues.add(textNodes.getLength() > 0 ? textNodes.item(0).getTextContent() : "");
            }
            rows.add(rowValues);
        }
        return rows;
    }

    private static String extractPdfText(byte[] pdfBytes) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (PdfReader reader = new PdfReader(pdfBytes)) {
            PdfTextExtractor extractor = new PdfTextExtractor(reader);
            for (int p = 1; p <= reader.getNumberOfPages(); p++) {
                sb.append(extractor.getTextFromPage(p)).append('\n');
            }
        }
        return sb.toString();
    }
}
