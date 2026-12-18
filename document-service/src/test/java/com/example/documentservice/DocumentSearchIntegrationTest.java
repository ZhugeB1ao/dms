package com.example.documentservice;

import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.Dossier;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.DossierRepository;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** BE-6: tìm theo từng tiêu chí và kết hợp; không lộ văn bản ngoài quyền. */
@SpringBootTest
@AutoConfigureMockMvc
class DocumentSearchIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired DossierRepository dossiers;

    long decision;
    long letter;
    long report;
    long dossierId;

    @BeforeEach
    void seed() {
        histories.deleteAll();
        attachments.deleteAll();
        documents.deleteAll();
        dossiers.deleteAll();
        dossierId = dossiers.save(Dossier.builder().code("HS1").codeNormalized("hs1").name("Hồ sơ").year(2026)
                .departmentId(1L).build()).getId();
        decision = save("Quyết định khen thưởng ĐÀO TẠO 100%", d -> {
            d.setDocNumber("15/2026/QĐ");
            d.setIssueDate(LocalDate.of(2026, 3, 10));
            d.setDossierId(dossierId);
        });
        letter = save("Công văn đề nghị", d -> {
            d.setDirection(DocumentDirection.INCOMING);
            d.setDocTypeId(2L);
            d.setUrgencyId(8L);
            d.setSender("Sở Giáo dục");
            d.setOriginalNumber("77/SGD_VP");
            d.setIncomingNumber("4/2026");
            d.setReceivedDate(LocalDate.of(2026, 5, 20));
        });
        report = save("Báo cáo tài chính", d -> {
            d.setDepartmentId(2L);
            d.setConfidentialityId(9L);
            d.setStatus(DocumentStatus.PENDING_PUBLICATION);
        });
        attachments.save(Attachment.builder().documentId(report).fileGroupId(UUID.randomUUID().toString()).fileName("a.pdf")
                .bucket("b").storageKey("k" + UUID.randomUUID()).mimeType("application/pdf").fileSize(1L).uploadedBy(1L)
                .ocrStatus(OcrStatus.DONE).ocrText("Phụ lục kinh phí NGHIÊN CỨU khoa học").build());
    }

    private long save(String summary, Consumer<Document> change) {
        Document d = Document.builder().direction(DocumentDirection.OUTGOING).docTypeId(1L).summary(summary).urgencyId(2L)
                .confidentialityId(3L).departmentId(1L).ownerId(10L).status(DocumentStatus.PUBLISHED).build();
        change.accept(d);
        return documents.save(d).getId();
    }

    /** Tìm với quyền ADMIN (thấy mọi văn bản đã gửi), truyền từng cặp tên-giá trị. */
    private List<Long> search(String... params) throws Exception {
        return searchAs("ADMIN", 9, params);
    }

    private List<Long> searchAs(String role, long department, String... params) throws Exception {
        var request = get("/api/documents").header("X-User-Id", 1).header("X-User-Role", role).header("X-Department-Id", department);
        for (int i = 0; i < params.length; i += 2) request.param(params[i], params[i + 1]);
        String body = mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        List<Number> ids = JsonPath.read(body, "$.content[*].id");
        return ids.stream().map(Number::longValue).toList();
    }

    @Test
    void eachCriterion_filtersOnItsOwn() throws Exception {
        assertThat(search()).containsExactly(report, letter, decision);
        assertThat(search("direction", "INCOMING")).containsExactly(letter);
        assertThat(search("status", "PENDING_PUBLICATION")).containsExactly(report);
        assertThat(search("docTypeId", "2")).containsExactly(letter);
        assertThat(search("departmentId", "2")).containsExactly(report);
        assertThat(search("urgencyId", "8")).containsExactly(letter);
        assertThat(search("confidentialityId", "9")).containsExactly(report);
        assertThat(search("dossierId", String.valueOf(dossierId))).containsExactly(decision);
    }

    /** Ngày của văn bản: ngày ban hành, chưa có thì ngày đến, chưa có nữa thì ngày tạo. */
    @Test
    void dateRange_usesIssueDate_thenReceivedDate_thenCreatedAt() throws Exception {
        assertThat(search("fromDate", "2026-03-10", "toDate", "2026-03-10")).containsExactly(decision);
        assertThat(search("fromDate", "2026-05-01", "toDate", "2026-05-31")).containsExactly(letter);
        String today = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh")).toString();
        assertThat(search("fromDate", today)).contains(report).doesNotContain(decision);
        assertThat(search("toDate", "2026-03-09")).isEmpty();
    }

    @Test
    void keyword_coversNumbersSenderAndFileText_ignoringCaseAndVietnameseAccents() throws Exception {
        for (String word : new String[]{"Quyết định", "quyet dinh", "QUYET DINH", "đào tạo", "dao tao", "15/2026/qd"}) {
            assertThat(search("keyword", word)).as(word).containsExactly(decision);
        }
        for (String word : new String[]{"so giao duc", "77/sgd_vp", "4/2026", "cong van de nghi"}) {
            assertThat(search("keyword", word)).as(word).containsExactly(letter);
        }
        assertThat(search("keyword", "nghien cuu")).containsExactly(report);
        assertThat(search("keyword", "100%")).containsExactly(decision);
        assertThat(search("keyword", "_%")).isEmpty();
    }

    @Test
    void keyword_returnsOcrSnippetOnlyWhenMatchedInAttachmentText() throws Exception {
        String ocrHit = mvc.perform(get("/api/documents").param("keyword", "nghien cuu")
                        .header("X-User-Id", 1).header("X-User-Role", "ADMIN").header("X-Department-Id", 9))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String snippet = JsonPath.read(ocrHit, "$.content[0].ocrSnippet");
        assertThat(snippet).contains("NGHIÊN CỨU");

        String summaryHit = mvc.perform(get("/api/documents").param("keyword", "quyet dinh")
                        .header("X-User-Id", 1).header("X-User-Role", "ADMIN").header("X-Department-Id", 9))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        List<String> noSnippets = JsonPath.read(summaryHit, "$.content[*].ocrSnippet");
        assertThat(noSnippets).isEmpty();
    }

    @Test
    void criteriaCombine_withAnd() throws Exception {
        assertThat(search("keyword", "cong van", "direction", "INCOMING", "docTypeId", "2", "urgencyId", "8",
                "fromDate", "2026-05-20", "toDate", "2026-05-20")).containsExactly(letter);
        assertThat(search("keyword", "cong van", "docTypeId", "1")).isEmpty();
    }

    @Test
    void search_neverReturnsDocumentsOutsideTheCallersRights() throws Exception {
        assertThat(searchAs("MANAGER", 1, "keyword", "nghien cuu")).isEmpty();
        assertThat(searchAs("MANAGER", 1, "departmentId", "2")).isEmpty();
        assertThat(searchAs("MANAGER", 2)).containsExactly(report);
        assertThat(searchAs("EMPLOYEE", 3, "keyword", "quyet dinh")).isEmpty();
    }

    @Test
    void sortsByAllowedColumns_missingValuesLast() throws Exception {
        assertThat(search("sort", "summary", "order", "asc")).containsExactly(report, letter, decision);
        assertThat(search("sort", "issueDate")).startsWith(decision);
        assertThat(search("sort", "issueDate", "order", "asc")).startsWith(decision);
        assertThat(search("order", "asc")).containsExactly(decision, letter, report);
    }

    /** Lỗi do request sai trả đúng khuôn {status, error, message} và không lộ tên lớp Java hay SQL. */
    @Test
    void badRequests_useOneErrorShape_withoutInternals() throws Exception {
        for (String url : List.of("/api/documents?sort=ownerId", "/api/documents?order=up", "/api/documents?status=nope",
                "/api/documents?fromDate=20-01-2026", "/api/documents/abc", "/api/documents?page=x")) {
            String body = mvc.perform(get(url).header("X-User-Id", 1).header("X-User-Role", "ADMIN").header("X-Department-Id", 1))
                    .andExpect(status().isBadRequest()).andReturn().getResponse().getContentAsString();
            assertThat(body).as(url).contains("\"message\"").contains("\"error\":\"Bad Request\"").doesNotContain("java.");
        }
    }

    @Test
    void oversizedKeyword_400() throws Exception {
        mvc.perform(get("/api/documents").header("X-User-Id", 1).header("X-User-Role", "ADMIN").header("X-Department-Id", 1)
                .param("keyword", "x".repeat(201))).andExpect(status().isBadRequest());
    }
}
