package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.messaging.OcrJobMessage;
import com.example.documentservice.messaging.OcrJobPublisher;
import com.example.documentservice.messaging.OcrJobRecovery;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.ObjectStorage;
import com.example.documentservice.service.OcrApiService;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class InternalAttachmentControllerTest {
    private static final String INTERNAL_TOKEN = "test-internal-token";
    private static final long OWNER = 10L;

    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired OcrApiService ocrApiService;
    @Autowired OcrProperties ocrProperties;
    @Autowired TransactionTemplate tx;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean ObjectStorage storage;
    @MockitoBean CatalogClient catalog;
    @MockitoBean OcrJobPublisher ocrJobPublisher;
    @MockitoBean EmbedJobPublisher embedJobPublisher;

    @BeforeEach
    void reset() {
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        jdbc.update("delete from attachments");
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");
    }

    private static <T extends AbstractMockHttpServletRequestBuilder<T>> T asOwner(T b) {
        return b.header("X-User-Id", OWNER)
                .header("X-User-Role", "EMPLOYEE")
                .header("X-Department-Id", 1L);
    }

    private Document createDoc(DocumentStatus status, Long currentApproverId) {
        return documents.saveAndFlush(Document.builder()
                .direction(DocumentDirection.INCOMING)
                .docTypeId(1L)
                .summary("Công văn kiểm thử nội bộ")
                .urgencyId(2L)
                .confidentialityId(3L)
                .departmentId(1L)
                .ownerId(OWNER)
                .status(status)
                .currentApproverId(currentApproverId)
                .build());
    }

    private Attachment createAttachment(long docId, String fileName, OcrStatus ocrStatus, Instant queuedAt) {
        return attachments.saveAndFlush(Attachment.builder()
                .documentId(docId)
                .fileGroupId(UUID.randomUUID().toString())
                .fileName(fileName)
                .bucket("attachments")
                .storageKey("documents/" + docId + "/g/v1/" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(128L)
                .versionNo(1)
                .isCurrent(true)
                .uploadedBy(OWNER)
                .ocrStatus(ocrStatus)
                .ocrQueuedAt(queuedAt)
                .ocrUpdatedAt(queuedAt)
                .build());
    }

    @Test
    void internalEndpoints_rejectMissingOrWrongTokenWith401() throws Exception {
        mvc.perform(get("/internal/attachments/1/content"))
                .andExpect(status().isUnauthorized());

        mvc.perform(put("/internal/attachments/1/ocr")
                        .header("X-Internal-Token", "wrong-token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\"}"))
                .andExpect(status().isUnauthorized());

        mvc.perform(get("/internal/attachments/1/embed-context"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void contentEndpoint_streamsFileWithHeadersAndReturns404WhenDeleted() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        Attachment att = createAttachment(doc.getId(), "Công văn 01.pdf", OcrStatus.PENDING, Instant.now());
        byte[] bytes = "%PDF-1.7\nhello-internal\n".getBytes(StandardCharsets.US_ASCII);
        when(storage.get("attachments", att.getStorageKey())).thenReturn(new ByteArrayInputStream(bytes));

        mvc.perform(get("/internal/attachments/" + att.getId() + "/content")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, containsString("application/pdf")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("filename*")))
                .andExpect(content().bytes(bytes));

        mvc.perform(get("/internal/attachments/999999/content")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isNotFound());

        doc.setDeletedAt(Instant.now());
        documents.saveAndFlush(doc);
        mvc.perform(get("/internal/attachments/" + att.getId() + "/content")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isNotFound());
    }

    @Test
    void ocrCallback_transitionsProcessingToDoneAndPublishesEmbedJob_swallowingMqFailure() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = createAttachment(doc.getId(), "scan.pdf", OcrStatus.PENDING, queuedAt);

        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\",\"queuedAt\":\"" + queuedAt + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("PENDING"));

        // Mismatched/stale queuedAt -> 409 Conflict
        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\",\"queuedAt\":\"" + queuedAt.minusSeconds(30) + "\"}"))
                .andExpect(status().isConflict());

        // Simulate RabbitMQ down during embed job publish: callback MUST still succeed
        doThrow(new RuntimeException("RabbitMQ down"))
                .when(embedJobPublisher).publishUpsert(att.getId(), doc.getId());

        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DONE\",\"ocrText\":\"Nội dung công văn\",\"queuedAt\":\"" + queuedAt + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("DONE"))
                .andExpect(jsonPath("$.ocrText").value("Nội dung công văn"));

        verify(embedJobPublisher).publishUpsert(att.getId(), doc.getId());

        Attachment saved = attachments.findById(att.getId()).orElseThrow();
        assertThat(saved.getOcrStatus()).isEqualTo(OcrStatus.DONE);
        assertThat(saved.getOcrText()).isEqualTo("Nội dung công văn");

        // Duplicate callback after DONE -> 409
        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DONE\",\"ocrText\":\"other\",\"queuedAt\":\"" + queuedAt + "\"}"))
                .andExpect(status().isConflict());

        // Soft-deleted doc -> 404
        doc.setDeletedAt(Instant.now());
        documents.saveAndFlush(doc);
        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void ocrCallback_failedStoresErrorWithoutDamagingAttachment_andDeadLetterAndRecoveryWork() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        Instant queuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment att = createAttachment(doc.getId(), "corrupt.pdf", OcrStatus.PENDING, queuedAt);

        mvc.perform(put("/internal/attachments/" + att.getId() + "/ocr")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"FAILED\",\"ocrError\":\"Corrupted PDF\",\"queuedAt\":\"" + queuedAt + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("FAILED"))
                .andExpect(jsonPath("$.ocrError").value("Corrupted PDF"));

        Attachment failed = attachments.findById(att.getId()).orElseThrow();
        assertThat(failed.getStorageKey()).isEqualTo(att.getStorageKey());
        verify(storage, never()).delete(anyString(), anyString());

        // Dead letter handler marks PENDING -> FAILED preserving file
        Instant dlQueued = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment dlAtt = createAttachment(doc.getId(), "dl.pdf", OcrStatus.PENDING, dlQueued);
        ocrApiService.markDeadLetterFailed(new OcrJobMessage(dlAtt.getId(), doc.getId(), dlQueued));
        Attachment dlAfter = attachments.findById(dlAtt.getId()).orElseThrow();
        assertThat(dlAfter.getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(dlAfter.getOcrError()).contains("Original file is intact");

        // Stale recovery only marks stale PENDING rows FAILED
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Attachment stale = createAttachment(doc.getId(), "stale.pdf", OcrStatus.PENDING,
                now.minus(ocrProperties.getPendingStaleTimeout()).minusSeconds(60));
        Attachment fresh = createAttachment(doc.getId(), "fresh.pdf", OcrStatus.PENDING, now.minusSeconds(10));
        new OcrJobRecovery(attachments, ocrProperties, tx).recoverStalePendingJobs();
        assertThat(attachments.findById(stale.getId()).orElseThrow().getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(attachments.findById(fresh.getId()).orElseThrow().getOcrStatus()).isEqualTo(OcrStatus.PENDING);
    }

    @Test
    void embedContextEndpoint_returnsAclMetadataWhenDoneAnd404WhenNotReadyOrDeleted() throws Exception {
        Document doc = createDoc(DocumentStatus.PENDING_PUBLICATION, 99L);
        Attachment att = createAttachment(doc.getId(), "circular.pdf", OcrStatus.PENDING, Instant.now());

        mvc.perform(get("/internal/attachments/" + att.getId() + "/embed-context")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isNotFound());

        att.setOcrStatus(OcrStatus.DONE);
        att.setOcrText("Văn bản học bổng 2026");
        attachments.saveAndFlush(att);

        mvc.perform(get("/internal/attachments/" + att.getId() + "/embed-context")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attachmentId").value(att.getId()))
                .andExpect(jsonPath("$.documentId").value(doc.getId()))
                .andExpect(jsonPath("$.fileName").value("circular.pdf"))
                .andExpect(jsonPath("$.summary").value("Công văn kiểm thử nội bộ"))
                .andExpect(jsonPath("$.ocrText").value("Văn bản học bổng 2026"))
                .andExpect(jsonPath("$.departmentId").value(1))
                .andExpect(jsonPath("$.ownerId").value(OWNER))
                .andExpect(jsonPath("$.assigneeIds[0]").value(99))
                .andExpect(jsonPath("$.status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.direction").value("INCOMING"));

        doc.setDeletedAt(Instant.now());
        documents.saveAndFlush(doc);
        mvc.perform(get("/internal/attachments/" + att.getId() + "/embed-context")
                        .header("X-Internal-Token", INTERNAL_TOKEN))
                .andExpect(status().isNotFound());
    }

    @Test
    void attachmentReplaceDeleteAndDocumentDelete_publishDeleteEmbedJobs() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        MockMultipartFile pdf1 = new MockMultipartFile("file", "v1.pdf", "application/pdf",
                "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII));
        MockMultipartFile pdf2 = new MockMultipartFile("file", "v2.pdf", "application/pdf",
                "%PDF-1.7\n2 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII));

        String uploadJson = mvc.perform(asOwner(multipart("/api/documents/" + doc.getId() + "/attachments").file(pdf1)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        long v1Id = ((Number) JsonPath.read(uploadJson, "$.id")).longValue();

        String replaceJson = mvc.perform(asOwner(
                        multipart("/api/documents/" + doc.getId() + "/attachments/" + v1Id + "/replace").file(pdf2)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        long v2Id = ((Number) JsonPath.read(replaceJson, "$.id")).longValue();

        verify(embedJobPublisher).publishDelete(v1Id, doc.getId());

        mvc.perform(asOwner(delete("/api/documents/" + doc.getId() + "/attachments/" + v2Id)))
                .andExpect(status().isNoContent());

        verify(embedJobPublisher).publishDelete(v2Id, doc.getId());

        mvc.perform(asOwner(delete("/api/documents/" + doc.getId())))
                .andExpect(status().isNoContent());

        verify(embedJobPublisher).publishDelete(null, doc.getId());
    }

    @Test
    void draftUpdate_republishesUpsertEmbedJobsOnlyForDoneCurrentAttachments() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        Attachment doneAtt = createAttachment(doc.getId(), "done.pdf", OcrStatus.DONE, Instant.now());
        Attachment pendingAtt = createAttachment(doc.getId(), "pending.pdf", null, null);

        mvc.perform(asOwner(put("/api/documents/" + doc.getId()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "direction": "OUTGOING",
                                  "docTypeId": 1,
                                  "summary": "Trích yếu đã cập nhật",
                                  "urgencyId": 2,
                                  "confidentialityId": 3
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary").value("Trích yếu đã cập nhật"));

        verify(embedJobPublisher).publishUpsert(doneAtt.getId(), doc.getId());
        verify(embedJobPublisher, never()).publishUpsert(pendingAtt.getId(), doc.getId());
    }

    @Test
    void readableEndpoint_returnsOnlyAttachmentsTheAskerCanOpen() throws Exception {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        long id = createAttachment(doc.getId(), "a.pdf", OcrStatus.DONE, Instant.now()).getId();

        readable(OWNER, id).andExpect(jsonPath("$[0]").value(id));
        readable(OWNER + 1, id).andExpect(jsonPath("$.length()").value(0));
    }

    private org.springframework.test.web.servlet.ResultActions readable(long userId, long attachmentId) throws Exception {
        return mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/internal/attachments/readable")
                        .header("X-Internal-Token", INTERNAL_TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":%d,\"role\":\"EMPLOYEE\",\"departmentId\":1,\"attachmentIds\":[%d]}"
                                .formatted(userId, attachmentId)))
                .andExpect(status().isOk());
    }

    @Test
    void staleRecovery_countsFromTheLastSignOfLife_notFromQueueing() {
        Document doc = createDoc(DocumentStatus.DRAFT, null);
        Instant old = Instant.now().minus(ocrProperties.getPendingStaleTimeout()).minusSeconds(60);
        Attachment running = createAttachment(doc.getId(), "long.pdf", OcrStatus.PENDING, old);
        running.setOcrUpdatedAt(Instant.now());
        attachments.saveAndFlush(running);

        new OcrJobRecovery(attachments, ocrProperties, tx).recoverStalePendingJobs();

        assertThat(attachments.findById(running.getId()).orElseThrow().getOcrStatus()).isEqualTo(OcrStatus.PENDING);
    }
}
