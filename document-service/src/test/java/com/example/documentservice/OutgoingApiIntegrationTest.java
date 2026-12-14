package com.example.documentservice;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.client.OrganizationClient;
import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentLinkRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class OutgoingApiIntegrationTest {
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentRecipientRepository recipients;
    @Autowired DocumentLinkRepository links;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean CatalogClient catalog;
    @MockitoBean DepartmentClient departments;
    @MockitoBean OrganizationClient organizations;

    enum User {
        OWNER(10, "EMPLOYEE", 1),
        COLLEAGUE(11, "EMPLOYEE", 1),
        MANAGER(30, "MANAGER", 1),
        OTHER_MANAGER(40, "MANAGER", 2),
        STRANGER(20, "EMPLOYEE", 2),
        ADMIN(1, "ADMIN", 9);

        final long id;
        final String role;
        final long dept;

        User(long id, String role, long dept) {
            this.id = id;
            this.role = role;
            this.dept = dept;
        }
    }

    @BeforeEach
    void reset() {
        links.deleteAll();
        recipients.deleteAll();
        jdbc.update("delete from assignments");
        attachments.deleteAll();
        histories.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from dossiers");

        when(catalog.activeName(CatalogClient.Type.SEND_METHOD, 10L)).thenReturn(Optional.of("Email"));
        when(catalog.activeName(CatalogClient.Type.SEND_METHOD, 11L)).thenReturn(Optional.of("Chuyển phát nhanh"));
        when(catalog.activeName(CatalogClient.Type.SEND_METHOD, 99L)).thenReturn(Optional.empty());

        when(departments.activeName(1L)).thenReturn(Optional.of("Phòng Hành chính"));
        when(departments.activeName(2L)).thenReturn(Optional.of("Phòng Kế hoạch"));
        when(departments.activeName(99L)).thenReturn(Optional.empty());

        when(organizations.activeName(5L)).thenReturn(Optional.of("Bộ Giáo dục"));
        when(organizations.activeName(6L)).thenReturn(Optional.of("Sở Tài chính"));
        when(organizations.activeName(99L)).thenReturn(Optional.empty());
    }

    private static MockHttpServletRequestBuilder as(User user, MockHttpServletRequestBuilder req) {
        return req.header("X-User-Id", user.id)
                .header("X-User-Role", user.role)
                .header("X-Department-Id", user.dept)
                .contentType(MediaType.APPLICATION_JSON);
    }

    private long docNumberSeq = 1;

    private Document saveDoc(DocumentDirection dir, DocumentStatus status, User owner, long deptId, String summary) {
        return documents.save(Document.builder()
                .direction(dir)
                .docTypeId(1L)
                .summary(summary)
                .urgencyId(2L)
                .confidentialityId(3L)
                .departmentId(deptId)
                .ownerId(owner.id)
                .status(status)
                .docNumber(status == DocumentStatus.PUBLISHED ? (docNumberSeq++ + "/2026/CV") : null)
                .originalNumber(dir == DocumentDirection.INCOMING ? "45/BGD" : null)
                .build());
    }

    // 1. OpenAPI
    @Test
    void openApi_exposesOutgoingEndpoints_andHidesCaller() throws Exception {
        var result = mvc.perform(get("/v3/api-docs")).andExpect(status().isOk());
        for (String[] op : List.of(
                new String[]{"/api/documents/{id}/recipients", "get"},
                new String[]{"/api/documents/{id}/recipients", "post"},
                new String[]{"/api/documents/{id}/recipients/{recipientId}", "put"},
                new String[]{"/api/documents/{id}/recipients/{recipientId}", "delete"},
                new String[]{"/api/documents/{id}/recipients/{recipientId}/sent", "patch"},
                new String[]{"/api/documents/{id}/links", "get"},
                new String[]{"/api/documents/{id}/links", "post"},
                new String[]{"/api/documents/{id}/links/{linkId}", "delete"}
        )) {
            String pathExpr = "$.paths['" + op[0] + "']." + op[1];
            result.andExpect(jsonPath(pathExpr + ".tags[0]").value("Outgoing"))
                    .andExpect(jsonPath(pathExpr + ".parameters[?(@.name=='caller')]").isEmpty());
        }
    }

    // 2. Recipient CRUD & NULL uniqueness
    @Test
    void recipients_crud_supportsMultipleInternalAndExternalRecipients_andInactivePreserveOnUpdate() throws Exception {
        Document outgoing = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.DRAFT, User.OWNER, 1L, "CV đi");

        String r1 = mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.departmentId").value(1))
                .andExpect(jsonPath("$.departmentName").value("Phòng Hành chính"))
                .andExpect(jsonPath("$.organizationId").doesNotExist())
                .andExpect(jsonPath("$.sendMethodName").value("Email"))
                .andExpect(jsonPath("$.dispatchStatus").value("PENDING"))
                .andExpect(jsonPath("$.sentDate").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        long id1 = ((Number) JsonPath.read(r1, "$.id")).longValue();

        // Second internal department (verifies NULL organization_id distinctness in UNIQUE)
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":2,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.departmentId").value(2));

        // First external organization
        String r3 = mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":5,"sendMethodId":10}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.organizationName").value("Bộ Giáo dục"))
                .andReturn().getResponse().getContentAsString();
        long id3 = ((Number) JsonPath.read(r3, "$.id")).longValue();

        // Second external organization (verifies NULL department_id distinctness in UNIQUE)
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":6,"sendMethodId":11}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.organizationName").value("Sở Tài chính"));

        mvc.perform(as(User.OWNER, get("/api/documents/{id}/recipients", outgoing.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(4)))
                .andExpect(jsonPath("$[0].id").value(id1));

        // Deactivate department 1, update sendMethodId while keeping unchanged departmentId=1
        when(departments.activeName(1L)).thenReturn(Optional.empty());
        mvc.perform(as(User.OWNER, put("/api/documents/{id}/recipients/{rid}", outgoing.getId(), id1))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":11}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.departmentId").value(1))
                .andExpect(jsonPath("$.departmentName").value("Phòng Hành chính"))
                .andExpect(jsonPath("$.sendMethodId").value(11))
                .andExpect(jsonPath("$.sendMethodName").value("Chuyển phát nhanh"));

        mvc.perform(as(User.OWNER, delete("/api/documents/{id}/recipients/{rid}", outgoing.getId(), id3)))
                .andExpect(status().isNoContent());

        mvc.perform(as(User.OWNER, get("/api/documents/{id}/recipients", outgoing.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)));
    }

    // 3. Validation, 503 & duplicate conflicts
    @Test
    void recipients_validationAndConflicts_returnFieldErrorsAnd503() throws Exception {
        Document outgoing = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.DRAFT, User.OWNER, 1L, "CV đi");

        // XOR: both set
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":5,"sendMethodId":10}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.departmentId").exists())
                .andExpect(jsonPath("$.fieldErrors.organizationId").exists());

        // XOR: neither set
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.departmentId").exists())
                .andExpect(jsonPath("$.fieldErrors.organizationId").exists());

        // Inactive dept & sendMethod
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":99,"organizationId":null,"sendMethodId":99}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.departmentId").exists())
                .andExpect(jsonPath("$.fieldErrors.sendMethodId").exists());

        // Inactive org
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":99,"sendMethodId":10}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.organizationId").exists());

        // Downstream 503
        when(departments.activeName(77L))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Department service unavailable"));
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":77,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isServiceUnavailable());

        // Duplicate department & duplicate organization -> 409 with fieldErrors
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated());
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":11}"""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.fieldErrors.departmentId").exists());

        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":5,"sendMethodId":10}"""))
                .andExpect(status().isCreated());
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", outgoing.getId()))
                        .content("""
                                {"departmentId":null,"organizationId":5,"sendMethodId":11}"""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.fieldErrors.organizationId").exists());
    }

    // 4. Mark as sent
    @Test
    void markRecipientSent_requiresPublishedAndLocksMutationsAfterSent() throws Exception {
        Document draft = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.DRAFT, User.OWNER, 1L, "CV dự thảo");
        Document pendingPub = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PENDING_PUBLICATION, User.OWNER, 1L, "CV chờ");
        Document published = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV ban hành");

        long draftRid = createDeptRecipient(User.OWNER, draft.getId(), 1L);
        long pendingRid = createDeptRecipient(User.OWNER, pendingPub.getId(), 1L);
        long pubRid1 = createDeptRecipient(User.OWNER, published.getId(), 1L);
        long pubRid2 = createDeptRecipient(User.OWNER, published.getId(), 2L);

        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", draft.getId(), draftRid)))
                .andExpect(status().isConflict());
        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", pendingPub.getId(), pendingRid)))
                .andExpect(status().isConflict());

        // Explicit sentDate
        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", published.getId(), pubRid1))
                        .content("""
                                {"sentDate":"2026-12-10"}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dispatchStatus").value("SENT"))
                .andExpect(jsonPath("$.sentDate").value("2026-12-10"));

        // Empty body defaults to today VN time
        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", published.getId(), pubRid2)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dispatchStatus").value("SENT"))
                .andExpect(jsonPath("$.sentDate").value(LocalDate.now(VN_ZONE).toString()));

        // Already SENT rejects second mark-sent, PUT, and DELETE with 409
        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", published.getId(), pubRid1)))
                .andExpect(status().isConflict());
        mvc.perform(as(User.OWNER, put("/api/documents/{id}/recipients/{rid}", published.getId(), pubRid1))
                        .content("""
                                {"departmentId":2,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isConflict());
        mvc.perform(as(User.OWNER, delete("/api/documents/{id}/recipients/{rid}", published.getId(), pubRid1)))
                .andExpect(status().isConflict());
    }

    // 5. Direction & permissions
    @Test
    void recipients_enforceDirectionAndPermissionsAcrossStatuses() throws Exception {
        Document incoming = saveDoc(DocumentDirection.INCOMING, DocumentStatus.NEW, User.MANAGER, 1L, "CV đến");
        Document internal = saveDoc(DocumentDirection.INTERNAL, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV nội bộ");
        Document draft = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.DRAFT, User.OWNER, 1L, "CV đi draft");
        Document pendingPub = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PENDING_PUBLICATION, User.OWNER, 1L, "CV đi pending");
        Document published = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV đi published");

        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/recipients", incoming.getId())))
                .andExpect(status().isBadRequest());
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", internal.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isBadRequest());

        // Colleague cannot see DRAFT, can read PUBLISHED, gets 403 on write
        mvc.perform(as(User.COLLEAGUE, get("/api/documents/{id}/recipients", draft.getId())))
                .andExpect(status().isNotFound());
        mvc.perform(as(User.COLLEAGUE, get("/api/documents/{id}/recipients", published.getId())))
                .andExpect(status().isOk());
        mvc.perform(as(User.COLLEAGUE, post("/api/documents/{id}/recipients", published.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isForbidden());

        // Stranger gets 404
        mvc.perform(as(User.STRANGER, get("/api/documents/{id}/recipients", published.getId())))
                .andExpect(status().isNotFound());
        mvc.perform(as(User.OTHER_MANAGER, get("/api/documents/{id}/recipients", published.getId())))
                .andExpect(status().isNotFound());

        // Owner, same-dept Manager, Admin can manage across DRAFT, PENDING_PUBLICATION, PUBLISHED
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/recipients", draft.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated());
        mvc.perform(as(User.MANAGER, post("/api/documents/{id}/recipients", pendingPub.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated());
        mvc.perform(as(User.ADMIN, post("/api/documents/{id}/recipients", published.getId()))
                        .content("""
                                {"departmentId":1,"organizationId":null,"sendMethodId":10}"""))
                .andExpect(status().isCreated());
    }

    // 6. Reply links CRUD & visibility
    @Test
    void links_crud_exposesRepliedToAndRepliedBy_andKeepsTargetOnUnlink() throws Exception {
        Document outgoing = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV trả lời");
        Document incoming = saveDoc(DocumentDirection.INCOMING, DocumentStatus.ASSIGNED, User.MANAGER, 1L, "CV đến cần trả lời");
        incoming.setAssigneeId(User.OWNER.id);
        documents.save(incoming);

        String created = mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(incoming.getId())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.sourceDocumentId").value(outgoing.getId()))
                .andExpect(jsonPath("$.targetDocumentId").value(incoming.getId()))
                .andExpect(jsonPath("$.linkType").value("REPLY"))
                .andExpect(jsonPath("$.relatedDocument.originalNumber").value("45/BGD"))
                .andExpect(jsonPath("$.relatedDocument.summary").value("CV đến cần trả lời"))
                .andExpect(jsonPath("$.relatedDocument.status").value("ASSIGNED"))
                .andReturn().getResponse().getContentAsString();
        long linkId = ((Number) JsonPath.read(created, "$.id")).longValue();

        mvc.perform(as(User.OWNER, get("/api/documents/{id}/links", outgoing.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedTo", hasSize(1)))
                .andExpect(jsonPath("$.repliedTo[0].relatedDocument.originalNumber").value("45/BGD"))
                .andExpect(jsonPath("$.repliedBy", hasSize(0)));

        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/links", incoming.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedTo", hasSize(0)))
                .andExpect(jsonPath("$.repliedBy", hasSize(1)))
                .andExpect(jsonPath("$.repliedBy[0].relatedDocument.documentNumber").value(outgoing.getDocNumber()))
                .andExpect(jsonPath("$.repliedBy[0].relatedDocument.summary").value("CV trả lời"))
                .andExpect(jsonPath("$.repliedBy[0].relatedDocument.status").value("PUBLISHED"));

        mvc.perform(as(User.OWNER, delete("/api/documents/{id}/links/{linkId}", outgoing.getId(), linkId)))
                .andExpect(status().isNoContent());

        assertThat(documents.findById(incoming.getId())).isPresent();
        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/links", incoming.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedBy", hasSize(0)));
    }

    // 7. Reply links guards & visibility filtering
    @Test
    void links_guardsAndVisibilityFiltering() throws Exception {
        Document outgoing = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.DRAFT, User.OWNER, 1L, "CV đi draft");
        Document otherOutgoing = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV đi khác");
        Document internal = saveDoc(DocumentDirection.INTERNAL, DocumentStatus.PUBLISHED, User.OWNER, 1L, "CV nội bộ");
        Document incoming = saveDoc(DocumentDirection.INCOMING, DocumentStatus.NEW, User.MANAGER, 1L, "CV đến");
        Document strangerIncoming = saveDoc(DocumentDirection.INCOMING, DocumentStatus.NEW, User.OTHER_MANAGER, 2L, "CV đến đơn vị khác");

        // Self-link
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(outgoing.getId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.targetDocumentId").exists());

        // Wrong target direction (OUTGOING & INTERNAL)
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(otherOutgoing.getId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.targetDocumentId").exists());
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(internal.getId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.targetDocumentId").exists());

        // Unsupported linkType
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REFERENCE"}""".formatted(incoming.getId())))
                .andExpect(status().isBadRequest());

        // Invisible target -> 403
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(strangerIncoming.getId())))
                .andExpect(status().isForbidden());

        // Assign incoming to OWNER so OWNER can link their own DRAFT outgoing doc
        incoming.setAssigneeId(User.OWNER.id);
        documents.save(incoming);

        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(incoming.getId())))
                .andExpect(status().isCreated());

        // Duplicate link -> 409
        mvc.perform(as(User.OWNER, post("/api/documents/{id}/links", outgoing.getId()))
                        .content("""
                                {"targetDocumentId":%d,"linkType":"REPLY"}""".formatted(incoming.getId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.fieldErrors.targetDocumentId").exists());

        // Manager can view incoming doc, but CANNOT see OWNER's DRAFT outgoing doc in repliedBy
        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/links", incoming.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedBy", hasSize(0)));

        // Owner sees it until source is soft-deleted
        mvc.perform(as(User.OWNER, get("/api/documents/{id}/links", incoming.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedBy", hasSize(1)));

        outgoing.setDeletedAt(Instant.now());
        documents.save(outgoing);

        mvc.perform(as(User.OWNER, get("/api/documents/{id}/links", incoming.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.repliedBy", hasSize(0)));
    }

    private long createDeptRecipient(User actor, long docId, long deptId) throws Exception {
        String res = mvc.perform(as(actor, post("/api/documents/{id}/recipients", docId))
                        .content("""
                                {"departmentId":%d,"organizationId":null,"sendMethodId":10}""".formatted(deptId)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(res, "$.id")).longValue();
    }

    @Test
    void recipientDepartment_readsOnlyWhatWasPublishedAndSentToIt_andLosesItOnRevoke() throws Exception {
        Document doc = saveDoc(DocumentDirection.OUTGOING, DocumentStatus.PUBLISHED, User.OWNER, 1L, "Gửi phòng 2");
        long recipientId = createDeptRecipient(User.OWNER, doc.getId(), 2L);
        mvc.perform(as(User.STRANGER, get("/api/documents/{id}", doc.getId()))).andExpect(status().isNotFound());

        mvc.perform(as(User.OWNER, patch("/api/documents/{id}/recipients/{rid}/sent", doc.getId(), recipientId)))
                .andExpect(status().isOk());

        mvc.perform(as(User.STRANGER, get("/api/documents/{id}", doc.getId()))).andExpect(status().isOk());
        mvc.perform(as(User.STRANGER, get("/api/documents/{id}/attachments", doc.getId()))).andExpect(status().isOk());
        mvc.perform(as(User.STRANGER, get("/api/documents/{id}/history", doc.getId())))
                .andExpect(status().isOk()).andExpect(jsonPath("$", hasSize(0)));
        // tên người soạn thảo/duyệt nội bộ không lộ cho đơn vị nhận
        mvc.perform(as(User.STRANGER, get("/api/documents/{id}/participants", doc.getId())))
                .andExpect(status().isNotFound());
        mvc.perform(as(User.STRANGER, get("/api/documents"))).andExpect(jsonPath("$.totalElements").value(1));
        // chỉ đọc
        mvc.perform(as(User.OTHER_MANAGER, post("/api/documents/{id}/revoke", doc.getId())).content("{\"reason\":\"x\"}"))
                .andExpect(status().isNotFound());

        mvc.perform(as(User.MANAGER, post("/api/documents/{id}/revoke", doc.getId())).content("{\"reason\":\"Sai\"}"))
                .andExpect(status().isOk());

        mvc.perform(as(User.STRANGER, get("/api/documents/{id}", doc.getId()))).andExpect(status().isNotFound());
        assertThat(recipients.findById(recipientId).orElseThrow()).satisfies(r -> {
            assertThat(r.getDispatchStatus()).isEqualTo(DispatchStatus.PENDING);
            assertThat(r.getSentDate()).isNull();
        });
    }
}
