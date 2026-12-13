package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.config.OcrProperties;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.messaging.OcrJobMessage;
import com.example.documentservice.messaging.OcrJobPublisher;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.ObjectStorage;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.AmqpConnectException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;

import java.net.ConnectException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class OcrApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired OcrProperties ocrProperties;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean ObjectStorage storage;
    @MockitoBean CatalogClient catalog;
    @MockitoBean OcrJobPublisher publisher;

    static final long OWNER = 10L;
    static final long COLLEAGUE = 11L;
    static final long STRANGER = 20L;

    @BeforeEach
    void reset() {
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        jdbc.update("delete from attachments");
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");
    }

    private static <T extends AbstractMockHttpServletRequestBuilder<T>> T as(long id, T b) {
        long dept = id == STRANGER ? 2L : 1L;
        return b.header("X-User-Id", id)
                .header("X-User-Role", "EMPLOYEE")
                .header("X-Department-Id", dept);
    }

    private Document createDoc(long owner, long dept, DocumentStatus status, String summary) {
        return documents.save(Document.builder()
                .direction(DocumentDirection.INCOMING)
                .docTypeId(1L)
                .summary(summary)
                .urgencyId(2L)
                .confidentialityId(3L)
                .departmentId(dept)
                .ownerId(owner)
                .status(status)
                .build());
    }

    private static MockMultipartFile pdfFile(String name) {
        return new MockMultipartFile("file", name, "application/pdf",
                "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII));
    }

    private static MockMultipartFile docxFile(String name) {
        return new MockMultipartFile("file", name,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                new byte[]{0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00});
    }

    private long uploadAttachment(long caller, long docId, MockMultipartFile file) throws Exception {
        String json = mvc.perform(as(caller, multipart("/api/documents/" + docId + "/attachments").file(file)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(json, "$.id")).longValue();
    }

    @Test
    void uploadAndReplace_neverAutoTriggerOcr() throws Exception {
        Document draft = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Draft scan doc");
        String uploadJson = mvc.perform(as(OWNER, multipart("/api/documents/" + draft.getId() + "/attachments")
                        .file(pdfFile("scan-v1.pdf"))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.ocrStatus").value(nullValue()))
                .andExpect(jsonPath("$.hasOcrText").value(false))
                .andReturn().getResponse().getContentAsString();
        long v1Id = ((Number) JsonPath.read(uploadJson, "$.id")).longValue();

        mvc.perform(as(OWNER, multipart("/api/documents/" + draft.getId() + "/attachments/" + v1Id + "/replace")
                        .file(pdfFile("scan-v2.pdf"))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.ocrStatus").value(nullValue()))
                .andExpect(jsonPath("$.hasOcrText").value(false));

        verifyNoInteractions(publisher);
    }

    @Test
    void triggerAndGetOcr_transitionsAndGuardsDuplicatesWhileAllowingRetryAfterDoneOrFailed() throws Exception {
        Document doc = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Academic memo");
        long attId = uploadAttachment(OWNER, doc.getId(), pdfFile("memo.pdf"));

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.attachmentId").value(attId))
                .andExpect(jsonPath("$.documentId").value(doc.getId()))
                .andExpect(jsonPath("$.ocrStatus").value("PENDING"))
                .andExpect(jsonPath("$.ocrQueuedAt").exists());

        verify(publisher).publish(any(OcrJobMessage.class));

        // Duplicate while fresh PENDING -> 409
        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isConflict());

        // Mark DONE directly and verify GET + re-trigger allowed
        Attachment att = attachments.findById(attId).orElseThrow();
        att.setOcrStatus(OcrStatus.DONE);
        att.setOcrText("Quyết định học bổng năm học 2026");
        att.setOcrUpdatedAt(Instant.now().truncatedTo(ChronoUnit.MILLIS));
        attachments.saveAndFlush(att);

        mvc.perform(as(OWNER, get("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("DONE"))
                .andExpect(jsonPath("$.ocrText").value("Quyết định học bổng năm học 2026"));

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("PENDING"));

        // Mark FAILED and verify retry allowed
        att = attachments.findById(attId).orElseThrow();
        att.setOcrStatus(OcrStatus.FAILED);
        att.setOcrError("Temporary failure");
        attachments.saveAndFlush(att);

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("PENDING"))
                .andExpect(jsonPath("$.ocrError").value(nullValue()));
    }

    @Test
    void triggerOcr_rejectsDocx415_andOversize413() throws Exception {
        Document doc = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Unsupported & large");
        long docxId = uploadAttachment(OWNER, doc.getId(), docxFile("notes.docx"));

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + docxId + "/ocr")))
                .andExpect(status().isUnsupportedMediaType());

        Attachment huge = attachments.saveAndFlush(Attachment.builder()
                .documentId(doc.getId())
                .fileGroupId(UUID.randomUUID().toString())
                .fileName("huge.pdf")
                .bucket("attachments")
                .storageKey("documents/" + doc.getId() + "/g/v1/" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(ocrProperties.getMaxFileSizeBytes() + 1L)
                .versionNo(1)
                .isCurrent(true)
                .uploadedBy(OWNER)
                .build());

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + huge.getId() + "/ocr")))
                .andExpect(status().isContentTooLarge());

        verifyNoInteractions(publisher);
    }

    @Test
    void ocrEndpoints_enforceAuthVisibilityCrossDocIdorAndPublishedColleagueAccess() throws Exception {
        Document doc1 = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Draft 1");
        Document doc2 = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Draft 2");
        long att1 = uploadAttachment(OWNER, doc1.getId(), pdfFile("secret.pdf"));

        mvc.perform(post("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/documents/ocr-attachments"))
                .andExpect(status().isUnauthorized());

        // Hidden draft -> 404 for colleague & stranger
        mvc.perform(as(COLLEAGUE, post("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isNotFound());
        mvc.perform(as(STRANGER, get("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isNotFound());

        // Cross-doc IDOR -> 404
        mvc.perform(as(OWNER, post("/api/documents/" + doc2.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isNotFound());
        mvc.perform(as(OWNER, get("/api/documents/" + doc2.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isNotFound());

        // Publish doc1: stranger still 404, colleague in dept 1 CAN trigger and view OCR
        doc1.setStatus(DocumentStatus.PUBLISHED);
        documents.saveAndFlush(doc1);

        mvc.perform(as(STRANGER, post("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isNotFound());
        mvc.perform(as(COLLEAGUE, post("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("PENDING"));
        mvc.perform(as(COLLEAGUE, get("/api/documents/" + doc1.getId() + "/attachments/" + att1 + "/ocr")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attachmentId").value(att1));
    }

    @Test
    void triggerOcr_whenBrokerUnavailable_marksFailedAndReturns503WithoutDamagingFile() throws Exception {
        Document doc = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Queue failure doc");
        long attId = uploadAttachment(OWNER, doc.getId(), pdfFile("scan.pdf"));

        doThrow(new AmqpConnectException(new ConnectException("RabbitMQ down")))
                .when(publisher).publish(any(OcrJobMessage.class));

        mvc.perform(as(OWNER, post("/api/documents/" + doc.getId() + "/attachments/" + attId + "/ocr")))
                .andExpect(status().isServiceUnavailable());

        Attachment failed = attachments.findById(attId).orElseThrow();
        assertThat(failed.getOcrStatus()).isEqualTo(OcrStatus.FAILED);
        assertThat(failed.getOcrError()).contains("OCR queue unavailable");
        assertThat(failed.getStorageKey()).isNotBlank();
    }

    @Test
    void listDocumentsKeyword_matchesCurrentDoneOcrTextWithLikeEscapingAndVisibility() throws Exception {
        Document visibleDone = createDoc(OWNER, 1L, DocumentStatus.PUBLISHED, "Public circular");
        Document visibleFailed = createDoc(OWNER, 1L, DocumentStatus.PUBLISHED, "Other circular");
        Document hiddenDone = createDoc(STRANGER, 2L, DocumentStatus.PUBLISHED, "Hidden circular");

        // Current DONE attachment with special LIKE chars (100%_bonus)
        attachments.saveAndFlush(Attachment.builder()
                .documentId(visibleDone.getId())
                .fileGroupId(UUID.randomUUID().toString())
                .fileName("circular.pdf")
                .bucket("attachments")
                .storageKey("k-" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(100L)
                .versionNo(1)
                .isCurrent(true)
                .uploadedBy(OWNER)
                .ocrStatus(OcrStatus.DONE)
                .ocrText("Tỷ lệ hoàn thành 100%_bonus cho sinh viên năm 2026.")
                .build());

        // Non-current v1 DONE attachment must NOT match keyword "archived_only"
        attachments.saveAndFlush(Attachment.builder()
                .documentId(visibleFailed.getId())
                .fileGroupId("g-old")
                .fileName("v1.pdf")
                .bucket("attachments")
                .storageKey("k-" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(100L)
                .versionNo(1)
                .isCurrent(false)
                .uploadedBy(OWNER)
                .ocrStatus(OcrStatus.DONE)
                .ocrText("archived_only term")
                .build());
        attachments.saveAndFlush(Attachment.builder()
                .documentId(visibleFailed.getId())
                .fileGroupId("g-old")
                .fileName("v2.pdf")
                .bucket("attachments")
                .storageKey("k-" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(100L)
                .versionNo(2)
                .isCurrent(true)
                .uploadedBy(OWNER)
                .ocrStatus(OcrStatus.FAILED)
                .ocrText("failed text should not match 100%_bonus")
                .build());

        attachments.saveAndFlush(Attachment.builder()
                .documentId(hiddenDone.getId())
                .fileGroupId(UUID.randomUUID().toString())
                .fileName("hidden.pdf")
                .bucket("attachments")
                .storageKey("k-" + UUID.randomUUID() + ".pdf")
                .mimeType("application/pdf")
                .fileSize(100L)
                .versionNo(1)
                .isCurrent(true)
                .uploadedBy(STRANGER)
                .ocrStatus(OcrStatus.DONE)
                .ocrText("Secret 100%_bonus for dept 2")
                .build());

        // Case-insensitive search on OCR text + LIKE special chars escaped -> returns only visibleDone
        mvc.perform(as(COLLEAGUE, get("/api/documents").param("keyword", "100%_BONUS")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value(visibleDone.getId()));

        // Archived non-current v1 & FAILED OCR text do not match
        mvc.perform(as(COLLEAGUE, get("/api/documents").param("keyword", "archived_only")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));

        mvc.perform(as(COLLEAGUE, get("/api/documents").param("keyword", "failed text")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));
    }

    @Test
    void listOcrAttachments_filtersStatusKeywordVisibilityAndExcludesDocx() throws Exception {
        Document mine = createDoc(OWNER, 1L, DocumentStatus.DRAFT, "Draft scan container");
        Document deptPub = createDoc(COLLEAGUE, 1L, DocumentStatus.DRAFT, "Scholarship notice");
        Document otherDept = createDoc(STRANGER, 2L, DocumentStatus.DRAFT, "Dept 2 scan");

        long pdfNotRun = uploadAttachment(OWNER, mine.getId(), pdfFile("scan-not-run.pdf"));
        uploadAttachment(OWNER, mine.getId(), docxFile("ignored.docx"));
        long pngDone = uploadAttachment(COLLEAGUE, deptPub.getId(),
                new MockMultipartFile("file", "notice.png", "image/png",
                        new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}));
        long strangerPdf = uploadAttachment(STRANGER, otherDept.getId(), pdfFile("stranger.pdf"));

        deptPub.setStatus(DocumentStatus.PUBLISHED);
        otherDept.setStatus(DocumentStatus.PUBLISHED);
        documents.saveAllAndFlush(java.util.List.of(deptPub, otherDept));

        Attachment aDone = attachments.findById(pngDone).orElseThrow();
        aDone.setOcrStatus(OcrStatus.DONE);
        aDone.setOcrText("Miễn học phí học kỳ 1");
        attachments.saveAndFlush(aDone);

        Attachment aStranger = attachments.findById(strangerPdf).orElseThrow();
        aStranger.setOcrStatus(OcrStatus.DONE);
        attachments.saveAndFlush(aStranger);

        // OWNER sees scan-not-run.pdf + notice.png (excludes ignored.docx & stranger.pdf)
        mvc.perform(as(OWNER, get("/api/documents/ocr-attachments")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(2));

        mvc.perform(as(OWNER, get("/api/documents/ocr-attachments").param("status", "NOT_RUN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].attachmentId").value(pdfNotRun));

        mvc.perform(as(OWNER, get("/api/documents/ocr-attachments")
                        .param("status", "DONE")
                        .param("keyword", "học phí")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].attachmentId").value(pngDone))
                .andExpect(jsonPath("$.content[0].documentSummary").value("Scholarship notice"))
                .andExpect(jsonPath("$.content[0].hasOcrText").value(true));

        mvc.perform(as(OWNER, get("/api/documents/ocr-attachments").param("status", "UNKNOWN")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void openApi_exposesOcrOperationsAndHidesCaller() throws Exception {
        mvc.perform(get("/v3/api-docs").accept(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/documents/{documentId}/attachments/{attachmentId}/ocr'].post").exists())
                .andExpect(jsonPath("$.paths['/api/documents/{documentId}/attachments/{attachmentId}/ocr'].get").exists())
                .andExpect(jsonPath("$.paths['/api/documents/ocr-attachments'].get").exists())
                .andExpect(jsonPath("$.paths['/api/documents/{documentId}/attachments/{attachmentId}/ocr'].post.parameters[?(@.name=='caller')]").isEmpty())
                .andExpect(jsonPath("$.paths['/api/documents/{documentId}/attachments/{attachmentId}/ocr'].get.parameters[?(@.name=='caller')]").isEmpty())
                .andExpect(jsonPath("$.paths['/api/documents/ocr-attachments'].get.parameters[?(@.name=='caller')]").isEmpty());
    }
}
