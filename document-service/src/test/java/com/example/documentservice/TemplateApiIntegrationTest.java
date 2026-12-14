package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.DocumentTemplateRepository;
import com.example.documentservice.service.ObjectStorage;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** BE-7: Admin quản lý mẫu; danh sách nhóm theo loại; tạo bản thảo từ mẫu mà mẫu gốc không đổi. */
@SpringBootTest
@AutoConfigureMockMvc
class TemplateApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentTemplateRepository templates;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @MockitoBean CatalogClient catalog;
    @MockitoBean ObjectStorage storage;
    @MockitoBean EmbedJobPublisher embedJobs;

    private static final byte[] PDF = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII);

    @BeforeEach
    void reset() {
        histories.deleteAll();
        attachments.deleteAll();
        documents.deleteAll();
        templates.deleteAll();
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        when(storage.get(anyString(), anyString())).thenAnswer(i -> new ByteArrayInputStream(PDF));
    }

    private static <B extends AbstractMockHttpServletRequestBuilder<B>> B as(String role, B b) {
        long id = "ADMIN".equals(role) ? 1 : 10;
        return b.header("X-User-Id", id).header("X-User-Role", role).header("X-Department-Id", "ADMIN".equals(role) ? 9 : 2);
    }

    private static String body(String name, long docTypeId) {
        return """
                {"name":"%s","docTypeId":%d,"direction":"OUTGOING","summary":"Quyết định về việc ...","urgencyId":2,"confidentialityId":3}"""
                .formatted(name, docTypeId);
    }

    private static MockMultipartFile file(String name) {
        return new MockMultipartFile("file", name, "application/pdf", PDF);
    }

    private ResultActions send(String role, HttpMethod method, String url, String json, MockMultipartFile file) throws Exception {
        var request = multipart(method, url);
        if (file != null) request.file(file);
        if (json != null) request.param("template", json);
        return mvc.perform(as(role, request));
    }

    private long created(String name, long docTypeId, MockMultipartFile file) throws Exception {
        return id(send("ADMIN", HttpMethod.POST, "/api/documents/templates", body(name, docTypeId), file)
                .andExpect(status().isCreated()));
    }

    private static long id(ResultActions result) throws Exception {
        Number id = JsonPath.read(result.andReturn().getResponse().getContentAsString(), "$.id");
        return id.longValue();
    }

    private ResultActions stop(String role, long id) throws Exception {
        return mvc.perform(as(role, patch("/api/documents/templates/{id}/status", id))
                .contentType(MediaType.APPLICATION_JSON).content("{\"active\":false}"));
    }

    private ResultActions draftFrom(long id) throws Exception {
        return mvc.perform(as("EMPLOYEE", post("/api/documents/templates/{id}/drafts", id)));
    }

    @Test
    void adminCreatesUpdatesAndStops_listGroupedByDocumentType() throws Exception {
        long decision = created("Quyết định", 1, file("qd.pdf"));
        created("Quyết định khen thưởng", 1, null);
        long letter = created("Công văn", 2, null);

        mvc.perform(as("EMPLOYEE", get("/api/documents/templates")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].docTypeId").value(1))
                .andExpect(jsonPath("$[0].templates.length()").value(2))
                .andExpect(jsonPath("$[0].templates[0].fileName").value("qd.pdf"))
                .andExpect(jsonPath("$[1].templates[0].id").value(letter));

        send("ADMIN", HttpMethod.PUT, "/api/documents/templates/" + decision, body("Quyết định mới", 1), null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Quyết định mới"))
                .andExpect(jsonPath("$.fileName").value("qd.pdf")); // không gửi tệp thì giữ tệp cũ
        verify(storage, never()).delete(anyString(), anyString());
        String oldKey = templates.findById(decision).orElseThrow().getStorageKey();
        send("ADMIN", HttpMethod.PUT, "/api/documents/templates/" + decision, body("Quyết định mới", 1), file("moi.pdf"))
                .andExpect(jsonPath("$.fileName").value("moi.pdf"));
        verify(storage).delete(anyString(), eq(oldKey));

        stop("ADMIN", letter).andExpect(status().isOk()).andExpect(jsonPath("$.active").value(false));
        mvc.perform(as("EMPLOYEE", get("/api/documents/templates")).param("includeInactive", "true"))
                .andExpect(jsonPath("$.length()").value(1)); // chỉ Admin thấy mẫu đã ngưng
        mvc.perform(as("ADMIN", get("/api/documents/templates")).param("includeInactive", "true"))
                .andExpect(jsonPath("$.length()").value(2));
        draftFrom(letter).andExpect(status().isConflict());
    }

    @Test
    void onlyAdminManagesTemplates() throws Exception {
        long id = created("Công văn", 1, null);
        for (String role : new String[]{"MANAGER", "EMPLOYEE"}) {
            send(role, HttpMethod.POST, "/api/documents/templates", body("x", 1), file("a.pdf")).andExpect(status().isForbidden());
            send(role, HttpMethod.PUT, "/api/documents/templates/" + id, body("x", 1), null).andExpect(status().isForbidden());
            stop(role, id).andExpect(status().isForbidden());
        }
        verify(storage, never()).put(anyString(), anyString(), any(), anyLong(), anyString());
    }

    @Test
    void draftFromTemplate_copiesAttributesAndFile_andTemplateStaysUnchanged() throws Exception {
        long template = created("Quyết định", 1, file("qd.pdf"));
        String templateKey = templates.findById(template).orElseThrow().getStorageKey();
        clearInvocations(storage);

        long draft = id(draftFrom(template)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.direction").value("OUTGOING"))
                .andExpect(jsonPath("$.docTypeId").value(1))
                .andExpect(jsonPath("$.summary").value("Quyết định về việc ..."))
                .andExpect(jsonPath("$.urgencyId").value(2))
                .andExpect(jsonPath("$.confidentialityId").value(3))
                .andExpect(jsonPath("$.ownerId").value(10))
                .andExpect(jsonPath("$.departmentId").value(2)));

        assertThat(attachments.findByDocumentIdAndIsCurrentTrueOrderByIdDesc(draft)).singleElement().satisfies(a -> {
            assertThat(a.getFileName()).isEqualTo("qd.pdf");
            assertThat(a.getStorageKey()).isNotEqualTo(templateKey);
        });
        verify(storage).get(anyString(), eq(templateKey));
        verify(storage).put(anyString(), startsWith("documents/from-template/"), any(), eq((long) PDF.length), eq("application/pdf"));

        mvc.perform(as("EMPLOYEE", put("/api/documents/{id}", draft)).contentType(MediaType.APPLICATION_JSON).content("""
                {"direction":"OUTGOING","docTypeId":1,"summary":"Đã sửa","urgencyId":2,"confidentialityId":3}"""))
                .andExpect(status().isOk());
        assertThat(templates.findById(template).orElseThrow().getSummary()).isEqualTo("Quyết định về việc ...");
        verify(storage, never()).delete(anyString(), anyString());
    }

    @Test
    void draftFromTemplate_whoseStoredFileHasNoExtension_stillWorks() throws Exception {
        long id = created("Quyết định", 1, file("qd.pdf"));
        var template = templates.findById(id).orElseThrow();
        template.setStorageKey("documents/templates/khong-duoi");
        templates.save(template);

        draftFrom(id).andExpect(status().isCreated());
    }

    @Test
    void invalidRequests_leaveNothingBehind() throws Exception {
        for (String bad : new String[]{null, "not json", "{}", body(" ", 1)}) {
            send("ADMIN", HttpMethod.POST, "/api/documents/templates", bad, null).andExpect(status().isBadRequest());
        }
        when(catalog.isActive(CatalogClient.Type.DOC_TYPE, 7)).thenReturn(false);
        send("ADMIN", HttpMethod.POST, "/api/documents/templates", body("x", 7), file("a.pdf")).andExpect(status().isBadRequest());
        send("ADMIN", HttpMethod.POST, "/api/documents/templates", body("x", 1).replace("OUTGOING", "INCOMING"), null)
                .andExpect(status().isBadRequest()); // công văn đến chỉ tạo qua tiếp nhận
        assertThat(templates.count()).isZero();
        draftFrom(999).andExpect(status().isNotFound());

        long template = created("Quyết định", 1, file("qd.pdf"));
        when(storage.get(anyString(), anyString()))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Object storage unavailable"));
        draftFrom(template).andExpect(status().isServiceUnavailable());
        assertThat(documents.count()).isZero();
    }
}
