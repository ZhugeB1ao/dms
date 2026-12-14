package com.example.documentservice;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * Yêu cầu BE-6: API chính phản hồi dưới 1 giây với 10.000 văn bản. Chỉ chạy trên PostgreSQL thật (xem WorkflowApiIntegrationTest
 * để biết biến môi trường); mỗi văn bản có một tệp đã OCR khoảng 3 KB chữ. Dùng database riêng để test, dữ liệu bị xóa.
 */
@SpringBootTest
@AutoConfigureMockMvc
class SearchPerformanceTest {
    private static final int DOCUMENTS = 10_000;

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Value("${spring.datasource.url}") String datasourceUrl;

    @Test
    void mainApis_respondUnderOneSecond_with10kDocuments() throws Exception {
        assumeTrue(datasourceUrl.startsWith("jdbc:postgresql"), "needs PostgreSQL");
        clean();
        jdbc.update("""
                INSERT INTO documents (direction, doc_type_id, summary, urgency_id, confidentiality_id, department_id, owner_id,
                                       status, doc_number)
                SELECT 'OUTGOING', 1 + n % 5, 'Quyết định số ' || n || ' về công tác đào tạo', 1 + n % 3, 1 + n % 2, 1 + n % 10,
                       100 + n % 50, 'PUBLISHED', n || '/2026/QĐ'
                FROM generate_series(1, ?) AS n""", DOCUMENTS);
        jdbc.update("""
                INSERT INTO attachments (document_id, file_group_id, file_name, bucket, storage_key, mime_type, file_size,
                                         uploaded_by, ocr_status, ocr_text)
                SELECT id, md5(id::text), 'scan.pdf', 'b', 'k' || id, 'application/pdf', 1, owner_id, 'DONE',
                       repeat('Nội dung trích xuất từ tệp đính kèm của văn bản. ', 60) || 'mã tra cứu ' || id
                FROM documents""");
        jdbc.update("""
                INSERT INTO document_history (document_id, action, from_status, to_status, actor_id)
                SELECT id, 'CREATE', NULL, 'DRAFT', owner_id FROM documents""");
        jdbc.execute("ANALYZE");
        long last = jdbc.queryForObject("select max(id) from documents", Long.class);

        Map<String, String> requests = new LinkedHashMap<>();
        requests.put("list", "/api/documents");
        requests.put("filters", "/api/documents?direction=OUTGOING&status=PUBLISHED&docTypeId=2&urgencyId=2&fromDate=2020-01-01");
        requests.put("keyword", "/api/documents?keyword=quyet%20dinh");
        requests.put("keyword in file text", "/api/documents?keyword=tra%20cuu%20" + last);
        requests.put("no result", "/api/documents?keyword=khongcotudaynao");
        requests.put("detail", "/api/documents/" + last);
        requests.put("history", "/api/documents/" + last + "/history");

        List<String> slow = new ArrayList<>();
        for (var request : requests.entrySet()) {
            timed(request.getValue()); // lần đầu làm nóng JVM và cache
            long millis = timed(request.getValue());
            System.out.println("PERF " + request.getKey() + ": " + millis + " ms");
            if (millis >= 1000) slow.add(request.getKey() + " " + millis + " ms");
        }
        clean();
        assertThat(slow).isEmpty();
    }

    /** Manager của một trong 10 đơn vị: đi qua đủ điều kiện quyền xem, không chỉ đường tắt của ADMIN. */
    private long timed(String url) throws Exception {
        long start = System.nanoTime();
        int code = mvc.perform(get(java.net.URI.create(url)).header("X-User-Id", 1).header("X-User-Role", "MANAGER")
                .header("X-Department-Id", 1 + DOCUMENTS % 10)).andReturn().getResponse().getStatus();
        assertThat(code).as(url).isEqualTo(200);
        return (System.nanoTime() - start) / 1_000_000;
    }

    private void clean() {
        jdbc.update("delete from document_history");
        jdbc.update("delete from attachments");
        jdbc.update("delete from documents");
    }
}
