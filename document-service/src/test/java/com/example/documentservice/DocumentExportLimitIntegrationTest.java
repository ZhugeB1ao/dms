package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentLinkRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "export.max-rows=2")
@AutoConfigureMockMvc
class DocumentExportLimitIntegrationTest {

    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired DocumentRecipientRepository recipients;
    @Autowired DocumentLinkRepository links;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean CatalogClient catalog;
    @MockitoBean DepartmentClient departments;

    @BeforeEach
    void seedThreeDocuments() {
        links.deleteAll();
        recipients.deleteAll();
        jdbc.update("delete from assignments");
        attachments.deleteAll();
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");

        when(catalog.activeNames(CatalogClient.Type.DOC_TYPE)).thenReturn(Map.of(1L, "Công văn"));
        when(departments.activeNames()).thenReturn(Map.of(1L, "Phòng Hành chính"));

        save(DocumentDirection.INTERNAL, "Văn bản nội bộ 1");
        save(DocumentDirection.INTERNAL, "Văn bản nội bộ 2");
        save(DocumentDirection.OUTGOING, "Công văn đi 3");
    }

    private void save(DocumentDirection direction, String summary) {
        documents.save(Document.builder()
                .direction(direction)
                .docTypeId(1L)
                .departmentId(1L)
                .ownerId(10L)
                .urgencyId(2L)
                .confidentialityId(3L)
                .status(DocumentStatus.PUBLISHED)
                .summary(summary)
                .build());
    }

    @Test
    void export_atExactLimitSucceeds_andAboveLimitReturns400WithGuidance() throws Exception {
        mvc.perform(get("/api/documents/export")
                        .header("X-User-Id", 1L)
                        .header("X-User-Role", "ADMIN")
                        .header("X-Department-Id", 9L)
                        .param("format", "xlsx")
                        .param("direction", "INTERNAL"))
                .andExpect(status().isOk());

        MvcResult overLimitXlsx = mvc.perform(get("/api/documents/export")
                        .header("X-User-Id", 1L)
                        .header("X-User-Role", "ADMIN")
                        .header("X-Department-Id", 9L)
                        .param("format", "xlsx"))
                .andExpect(status().isBadRequest())
                .andReturn();
        assertThat(overLimitXlsx.getResponse().getErrorMessage())
                .contains("2-row limit")
                .contains("found 3 rows")
                .contains("narrow your filters");

        MvcResult overLimitPdf = mvc.perform(get("/api/documents/export")
                        .header("X-User-Id", 1L)
                        .header("X-User-Role", "ADMIN")
                        .header("X-Department-Id", 9L)
                        .param("format", "pdf"))
                .andExpect(status().isBadRequest())
                .andReturn();
        assertThat(overLimitPdf.getResponse().getErrorMessage())
                .contains("2-row limit");
    }
}
