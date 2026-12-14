package com.example.documentservice;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.OrganizationClient;
import com.example.documentservice.entity.HistoryAction;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AssignmentRepository;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.ObjectStorage;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** BE-5: đăng ký công văn đến, giao, nhận, hoàn thành; số đến theo năm; quyền xem. */
@SpringBootTest
@AutoConfigureMockMvc
class IncomingApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AssignmentRepository assignments;
    @Autowired AttachmentRepository attachments;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean CatalogClient catalog;
    @MockitoBean AccountClient accounts;
    @MockitoBean OrganizationClient organizations;
    @MockitoBean ObjectStorage storage;
    @MockitoBean EmbedJobPublisher embedJobs;

    static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    static final int YEAR = LocalDate.now(ZONE).getYear();

    enum User {
        MANAGER(30, "MANAGER", 1), MANAGER2(31, "MANAGER", 1), STAFF(10, "EMPLOYEE", 1), COLLEAGUE(11, "EMPLOYEE", 1),
        OTHER_MANAGER(40, "MANAGER", 2), OTHER_STAFF(41, "EMPLOYEE", 2), ADMIN(1, "ADMIN", 9);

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
        histories.deleteAll();
        attachments.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from number_counters");
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        when(organizations.activeName(5)).thenReturn(Optional.of("Sở GD&ĐT"));
        for (User u : User.values()) account(u, true);
        when(accounts.listActive(1, "EMPLOYEE")).thenReturn(List.of(info(User.STAFF, true), info(User.COLLEAGUE, true)));
    }

    private static AccountInfo info(User u, boolean active) {
        return AccountInfo.newBuilder().setId(u.id).setUsername(u.name().toLowerCase())
                .setRole(u.role).setDepartmentId(u.dept).setActive(active).build();
    }

    private void account(User u, boolean active) {
        when(accounts.find(u.id)).thenReturn(Optional.of(info(u, active)));
    }

    // ── Hỗ trợ ─────────────────────────────────────────────────────────────────

    private static <B extends AbstractMockHttpServletRequestBuilder<B>> B as(User u, B b) {
        return b.header("X-User-Id", u.id).header("X-User-Role", u.role).header("X-Department-Id", u.dept);
    }

    private static String registration(String received, String dueAt) {
        return """
                {"originalNumber":"12/SGDĐT-VP","sendingOrganizationId":5,"receivedDate":"%s","dueAt":"%s",
                 "summary":"Đề nghị báo cáo","documentTypeId":1,"urgencyId":2,"confidentialityId":3}""".formatted(received, dueAt);
    }

    private static final String REGISTRATION = registration("2026-01-10", "2030-01-20T17:00:00+07:00");

    private static MockMultipartFile scan() {
        return new MockMultipartFile("file", "scan.pdf", "application/pdf",
                "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n".getBytes(StandardCharsets.US_ASCII));
    }

    private ResultActions register(User u, String json, MockMultipartFile file) throws Exception {
        var request = multipart("/api/documents/incoming/register");
        if (file != null) request.file(file);
        if (json != null) request.param("registration", json);
        return mvc.perform(as(u, request));
    }

    private long registered() throws Exception {
        return id(register(User.MANAGER, REGISTRATION, null).andExpect(status().isCreated()));
    }

    private static long id(ResultActions result) throws Exception {
        Number id = JsonPath.read(result.andReturn().getResponse().getContentAsString(), "$.id");
        return id.longValue();
    }

    private ResultActions transition(User u, long id, String json) throws Exception {
        return mvc.perform(as(u, post("/api/documents/{id}/incoming/transition", id)).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private static String assign(User to) {
        return """
                {"action":"assign","assigneeId":%d,"instructions":"Soạn báo cáo","dueAt":"2030-02-01T17:00:00+07:00","version":1}"""
                .formatted(to.id);
    }

    private static final String ACCEPT = "{\"action\":\"accept\"}";
    private static final String COMPLETE = "{\"action\":\"complete\",\"result\":\"Đã gửi báo cáo\"}";

    private ResultActions view(User u, long id) throws Exception {
        return mvc.perform(as(u, get("/api/documents/{id}", id)));
    }

    // ── Luồng đầy đủ ───────────────────────────────────────────────────────────

    @Test
    void fullFlow_registerAssignAcceptComplete() throws Exception {
        long id = id(register(User.MANAGER, REGISTRATION, scan())
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("NEW"))
                .andExpect(jsonPath("$.direction").value("INCOMING"))
                .andExpect(jsonPath("$.incomingNumber").value("1/" + YEAR))
                .andExpect(jsonPath("$.sender").value("Sở GD&ĐT"))
                .andExpect(jsonPath("$.receivedDate").value("2026-01-10"))
                .andExpect(jsonPath("$.incoming.originalNumber").value("12/SGDĐT-VP"))
                .andExpect(jsonPath("$.incoming.registerNumber").value(1))
                .andExpect(jsonPath("$.incoming.registerYear").value(YEAR))
                .andExpect(jsonPath("$.incoming.registeredBy").value(30))
                .andExpect(jsonPath("$.incoming.overdue").value(false)));
        assertThat(attachments.findByDocumentIdAndIsCurrentTrueOrderByIdDesc(id))
                .singleElement().satisfies(a -> assertThat(a.getFileName()).isEqualTo("scan.pdf"));

        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/incoming/assignees", id)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(10))
                .andExpect(jsonPath("$[0].name").value("staff"));

        transition(User.MANAGER, id, assign(User.STAFF))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ASSIGNED"))
                .andExpect(jsonPath("$.incoming.assigneeId").value(10))
                .andExpect(jsonPath("$.incoming.assignedBy").value(30))
                .andExpect(jsonPath("$.incoming.instructions").value("Soạn báo cáo"))
                .andExpect(jsonPath("$.incoming.dueAt").value("2030-02-01T10:00:00Z"));

        mvc.perform(as(User.STAFF, get("/api/documents/incoming/my-tasks")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.content[0].id").value(id));
        mvc.perform(as(User.STAFF, get("/api/documents/incoming/my-tasks")).param("status", "COMPLETED"))
                .andExpect(jsonPath("$.totalElements").value(0));
        mvc.perform(as(User.COLLEAGUE, get("/api/documents/incoming/my-tasks"))).andExpect(jsonPath("$.totalElements").value(0));

        transition(User.STAFF, id, ACCEPT).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PROCESSING"));
        transition(User.STAFF, id, COMPLETE)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.incoming.result").value("Đã gửi báo cáo"));

        assertThat(histories.findByDocumentIdOrderByIdAsc(id))
                .extracting(h -> h.getAction() + ":" + h.getToStatus() + ":" + h.getActorId() + ":" + h.getComment())
                .containsExactly(
                        HistoryAction.REGISTER + ":NEW:30:null",
                        HistoryAction.ASSIGN + ":ASSIGNED:30:Soạn báo cáo",
                        HistoryAction.ACCEPT + ":PROCESSING:10:null",
                        HistoryAction.COMPLETE + ":COMPLETED:10:Đã gửi báo cáo");
    }

    // ── Đăng ký ────────────────────────────────────────────────────────────────

    @Test
    void register_anyRole_inOwnDepartment_thenItsManagerOrAdminAssigns() throws Exception {
        long byStaff = id(register(User.STAFF, REGISTRATION, scan()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.departmentId").value(1)));
        register(User.ADMIN, REGISTRATION, null).andExpect(status().isCreated()).andExpect(jsonPath("$.departmentId").value(9));

        view(User.STAFF, byStaff).andExpect(status().isOk());
        transition(User.STAFF, byStaff, assign(User.COLLEAGUE)).andExpect(status().isForbidden()); // đăng ký không kèm quyền giao
        mvc.perform(as(User.ADMIN, get("/api/documents/{id}/incoming/assignees", byStaff))).andExpect(status().isOk());
        transition(User.ADMIN, byStaff, assign(User.COLLEAGUE)).andExpect(status().isOk());
    }

    @Test
    void register_invalidInput_400_andNoNumberConsumed() throws Exception {
        for (String bad : new String[]{null, "not json", "{}", REGISTRATION.replace("12/SGDĐT-VP", " "),
                REGISTRATION.replace("\"sendingOrganizationId\":5", "\"sendingOrganizationId\":6"),
                registration("2026-01-10", "2026-01-09T17:00:00+07:00")}) {
            register(User.MANAGER, bad, null).andExpect(status().isBadRequest());
        }
        register(User.MANAGER, REGISTRATION, new MockMultipartFile("file", "a.exe", "application/octet-stream", new byte[]{1}))
                .andExpect(status().isUnsupportedMediaType());
        when(organizations.activeName(5)).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "down"));
        register(User.MANAGER, REGISTRATION, null).andExpect(status().isServiceUnavailable());
        assertThat(documents.count()).isZero();

        doReturn(Optional.of("Sở")).when(organizations).activeName(5);
        register(User.MANAGER, REGISTRATION, null).andExpect(jsonPath("$.incoming.registerNumber").value(1));
    }

    @Test
    void registerNumbers_neverDuplicate_underConcurrency() throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(10)) {
            List<Future<Integer>> codes = IntStream.range(0, 10).mapToObj(i -> pool.submit(() -> {
                start.await();
                return register(User.MANAGER, REGISTRATION, null).andReturn().getResponse().getStatus();
            })).toList();
            start.countDown();
            for (var code : codes) assertThat(code.get(60, TimeUnit.SECONDS)).isEqualTo(201);
        }
        List<Integer> numbers = new ArrayList<>(documents.findAll().stream().map(d -> d.getRegisterNumber()).toList());
        assertThat(numbers).containsExactlyInAnyOrderElementsOf(IntStream.rangeClosed(1, 10).boxed().toList());
    }

    // ── Thứ tự trạng thái và quyền ─────────────────────────────────────────────

    @Test
    void transitions_onlyInOrder_andOnlyByTheRightPerson() throws Exception {
        long id = registered();
        transition(User.MANAGER, id, ACCEPT).andExpect(status().isForbidden());
        transition(User.STAFF, id, assign(User.STAFF)).andExpect(status().isNotFound());
        transition(User.OTHER_MANAGER, id, assign(User.STAFF)).andExpect(status().isNotFound());

        transition(User.MANAGER2, id, assign(User.STAFF)).andExpect(status().isOk());
        transition(User.STAFF, id, assign(User.COLLEAGUE)).andExpect(status().isForbidden());
        transition(User.STAFF, id, COMPLETE).andExpect(status().isConflict()); // chưa nhận
        transition(User.MANAGER, id, ACCEPT).andExpect(status().isForbidden());
        transition(User.COLLEAGUE, id, ACCEPT).andExpect(status().isNotFound());

        transition(User.STAFF, id, ACCEPT).andExpect(status().isOk());
        transition(User.STAFF, id, ACCEPT).andExpect(status().isConflict());
        transition(User.STAFF, id, "{\"action\":\"complete\",\"result\":\" \"}").andExpect(status().isBadRequest());
        transition(User.STAFF, id, COMPLETE).andExpect(status().isOk());
        transition(User.STAFF, id, COMPLETE).andExpect(status().isConflict());
        transition(User.MANAGER, id, assign(User.COLLEAGUE)).andExpect(status().isConflict()); // xong rồi thì không giao lại
        transition(User.STAFF, id, "{\"action\":\"reopen\"}").andExpect(status().isBadRequest());
        assertThat(histories.findByDocumentIdOrderByIdAsc(id)).hasSize(4);
    }

    @Test
    void reassign_keepsOldRecordsAsHistory_andNewAssigneeStartsOver() throws Exception {
        long id = registered();
        transition(User.MANAGER, id, assign(User.STAFF)).andExpect(status().isOk());
        transition(User.STAFF, id, ACCEPT).andExpect(status().isOk());
        mvc.perform(as(User.MANAGER2, get("/api/documents/{id}/incoming/assignees", id))).andExpect(status().isOk());

        transition(User.MANAGER2, id, assign(User.COLLEAGUE))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ASSIGNED"))
                .andExpect(jsonPath("$.incoming.assigneeId").value(11));

        assertThat(assignments.findByDocumentIdOrderByIdAsc(id))
                .extracting(a -> a.getAssigneeId() + ":" + a.getAssignedBy() + ":" + a.getRole() + ":" + a.getInstruction() + ":" + a.isCurrent())
                .containsExactly("10:30:PRIMARY:Soạn báo cáo:false", "11:31:PRIMARY:Soạn báo cáo:true");
        transition(User.STAFF, id, COMPLETE).andExpect(status().isNotFound());
        mvc.perform(as(User.STAFF, get("/api/documents/incoming/my-tasks"))).andExpect(jsonPath("$.totalElements").value(0));
        transition(User.COLLEAGUE, id, ACCEPT).andExpect(status().isOk());
    }

    @Test
    void participants_nameAnAssigneeWhoWasReplacedBeforeActing() throws Exception {
        long id = registered();
        transition(User.MANAGER, id, assign(User.STAFF)).andExpect(status().isOk());
        transition(User.MANAGER, id, assign(User.COLLEAGUE)).andExpect(status().isOk());

        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/participants", id))).andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", containsInAnyOrder(10, 11, 30)));
    }

    @Test
    void assign_requiresActiveEmployeeOfTheDepartment_instructions_andDeadline() throws Exception {
        long id = registered();
        account(User.COLLEAGUE, false);
        for (User bad : new User[]{User.COLLEAGUE, User.OTHER_STAFF, User.MANAGER2}) {
            transition(User.MANAGER, id, assign(bad)).andExpect(status().isBadRequest());
        }
        transition(User.MANAGER, id, assign(User.STAFF).replace("Soạn báo cáo", " ")).andExpect(status().isBadRequest());
        transition(User.MANAGER, id, assign(User.STAFF).replace("2030-02-01", "2025-12-01")).andExpect(status().isBadRequest());
        transition(User.MANAGER, id, "{\"action\":\"assign\"}").andExpect(status().isBadRequest());
        view(User.MANAGER, id).andExpect(jsonPath("$.status").value("NEW"));
    }

    @Test
    void registeredDocument_visibleOnlyToDepartmentManagers_assignee_andAdmin() throws Exception {
        long id = registered();
        transition(User.MANAGER, id, assign(User.STAFF)).andExpect(status().isOk());

        for (User u : new User[]{User.MANAGER, User.MANAGER2, User.STAFF, User.ADMIN}) view(u, id).andExpect(status().isOk());
        for (User u : new User[]{User.COLLEAGUE, User.OTHER_MANAGER, User.OTHER_STAFF}) {
            view(u, id).andExpect(status().isNotFound());
            mvc.perform(as(u, get("/api/documents"))).andExpect(jsonPath("$.totalElements").value(0));
        }
    }

    @Test
    void registeredDocument_isNotADraft_noEditDeleteOrApproval() throws Exception {
        long id = registered();
        mvc.perform(as(User.MANAGER, delete("/api/documents/{id}", id))).andExpect(status().isConflict());
        mvc.perform(as(User.MANAGER, put("/api/documents/{id}", id)).contentType(MediaType.APPLICATION_JSON).content("""
                {"direction":"OUTGOING","docTypeId":1,"summary":"x","urgencyId":2,"confidentialityId":3}"""))
                .andExpect(status().isConflict());
        mvc.perform(as(User.MANAGER, post("/api/documents/{id}/submit", id)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"approverId\":30}")).andExpect(status().isConflict());
    }

    @Test
    void list_filtersByProcessingStatus_andOverdue() throws Exception {
        long late = id(register(User.MANAGER, registration("2026-01-10", "2026-01-11T17:00:00+07:00"), null)
                .andExpect(jsonPath("$.incoming.overdue").value(true)));
        long onTime = registered();

        mvc.perform(as(User.MANAGER, get("/api/documents")).param("direction", "INCOMING").param("overdueOnly", "true"))
                .andExpect(jsonPath("$.totalElements").value(1)).andExpect(jsonPath("$.content[0].id").value(late));
        mvc.perform(as(User.MANAGER, get("/api/documents")).param("status", "NEW"))
                .andExpect(jsonPath("$.totalElements").value(2));

        transition(User.MANAGER, late, assign(User.STAFF).replace("2030-02-01", "2026-01-12")).andExpect(status().isOk());
        transition(User.MANAGER, onTime, assign(User.STAFF)).andExpect(status().isOk());
        mvc.perform(as(User.STAFF, get("/api/documents/incoming/my-tasks")).param("overdueOnly", "true"))
                .andExpect(jsonPath("$.totalElements").value(1)).andExpect(jsonPath("$.content[0].id").value(late));
        transition(User.STAFF, late, ACCEPT).andExpect(status().isOk());
        transition(User.STAFF, late, COMPLETE).andExpect(jsonPath("$.incoming.overdue").value(false));
        mvc.perform(as(User.MANAGER, get("/api/documents")).param("overdueOnly", "true"))
                .andExpect(jsonPath("$.totalElements").value(0));
    }

    @Test
    void registrarMayAddButNotDeleteAttachments_untilCompleted() throws Exception {
        long id = registered();
        transition(User.MANAGER, id, assign(User.STAFF)).andExpect(status().isOk());
        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/history", id)))
                .andExpect(jsonPath("$[1].assigneeId").value(10))
                .andExpect(jsonPath("$[1].dueAt").value("2030-02-01T10:00:00Z"));

        mvc.perform(as(User.STAFF, multipart("/api/documents/{id}/attachments", id).file(scan()))).andExpect(status().isForbidden());
        String added = mvc.perform(as(User.MANAGER, multipart("/api/documents/{id}/attachments", id).file(scan())))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        Number attachmentId = JsonPath.read(added, "$.id");
        mvc.perform(as(User.MANAGER, delete("/api/documents/{id}/attachments/{a}", id, attachmentId)))
                .andExpect(status().isConflict());

        transition(User.STAFF, id, ACCEPT).andExpect(status().isOk());
        transition(User.STAFF, id, COMPLETE).andExpect(status().isOk());
        mvc.perform(as(User.MANAGER, multipart("/api/documents/{id}/attachments", id).file(scan()))).andExpect(status().isConflict());
    }
}
