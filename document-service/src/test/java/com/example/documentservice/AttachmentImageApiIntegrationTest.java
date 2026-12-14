package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.messaging.OcrJobPublisher;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.ObjectStorage;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class AttachmentImageApiIntegrationTest {
    private static final long OWNER = 10L;
    private static final long STRANGER = 20L;
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1, 2, 3};

    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean ObjectStorage storage;
    @MockitoBean CatalogClient catalog;
    @MockitoBean OcrJobPublisher publisher;

    private long docId;
    private long attachmentId;

    private static <T extends AbstractMockHttpServletRequestBuilder<T>> T as(long id, T b) {
        return b.header("X-User-Id", id).header("X-User-Role", "EMPLOYEE").header("X-Department-Id", id == STRANGER ? 2L : 1L);
    }

    @BeforeEach
    void draftWithPendingOcr() throws Exception {
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        when(storage.presignGet(anyString(), anyString(), anyString(), anyString(), anyBoolean(), anyInt()))
                .thenAnswer(call -> "http://minio/" + call.getArgument(2) + "?inline=" + call.getArgument(4));
        jdbc.update("delete from attachments");
        jdbc.update("delete from document_history");
        documents.deleteAll();
        docId = documents.save(Document.builder()
                .direction(DocumentDirection.INCOMING).docTypeId(1L).summary("Công văn có hình").urgencyId(2L)
                .confidentialityId(3L).departmentId(1L).ownerId(OWNER).status(DocumentStatus.DRAFT).build()).getId();
        MockMultipartFile pdf = new MockMultipartFile("file", "cong-van.pdf", "application/pdf",
                "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII));
        String json = mvc.perform(as(OWNER, multipart("/api/documents/" + docId + "/attachments").file(pdf)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        attachmentId = ((Number) JsonPath.read(json, "$.id")).longValue();
        mvc.perform(as(OWNER, post(attachmentPath() + "/ocr"))).andExpect(status().isAccepted());
    }

    private String attachmentPath() {
        return "/api/documents/" + docId + "/attachments/" + attachmentId;
    }

    private org.springframework.test.web.servlet.ResultActions upload(int imageNo, byte[] body, String token) throws Exception {
        return mvc.perform(put("/internal/attachments/" + attachmentId + "/images/" + imageNo + "?page=2")
                .header("X-Internal-Token", token).contentType(MediaType.IMAGE_PNG).content(body));
    }

    @Test
    void workerUploads_visibleUsersList_andDeleteRemovesTheFiles() throws Exception {
        upload(1, PNG, "test-internal-token").andExpect(status().isNoContent());
        upload(1, PNG, "test-internal-token").andExpect(status().isNoContent()); // job giao lại: không nhân đôi

        mvc.perform(as(OWNER, get(attachmentPath() + "/images")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].pageNo").value(2))
                .andExpect(jsonPath("$[0].url").value("http://minio/cong-van-1.png?inline=true"))
                .andExpect(jsonPath("$[0].downloadUrl").value("http://minio/cong-van-1.png?inline=false"));
        mvc.perform(as(STRANGER, get(attachmentPath() + "/images"))).andExpect(status().isNotFound());

        mvc.perform(as(OWNER, delete(attachmentPath()))).andExpect(status().isNoContent());
        verify(storage).delete(eq("attachments"), contains("/images/1.png"));
    }

    @Test
    void rejectsWrongToken_nonPng_badNumber_andFinishedJob() throws Exception {
        upload(1, PNG, "wrong").andExpect(status().isUnauthorized());
        upload(1, "<html>".getBytes(StandardCharsets.US_ASCII), "test-internal-token").andExpect(status().isUnsupportedMediaType());
        upload(51, PNG, "test-internal-token").andExpect(status().isBadRequest());

        jdbc.update("update attachments set ocr_status = 'DONE' where id = ?", attachmentId);
        upload(1, PNG, "test-internal-token").andExpect(status().isConflict());
        mvc.perform(as(OWNER, get(attachmentPath() + "/images"))).andExpect(jsonPath("$.length()").value(0));
    }
}
