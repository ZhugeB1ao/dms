package com.example.documentservice;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.entity.*;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.repository.NumberCounterRepository;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Quy trình duyệt, cấp số, công bố, thu hồi. Mặc định chạy trên H2; chạy lại trên PostgreSQL thật (khóa dòng đúng như lúc vận hành)
 * bằng cách đặt SPRING_DATASOURCE_URL, _USERNAME, _PASSWORD, _DRIVER_CLASS_NAME (database dùng riêng để test, dữ liệu bị xóa) và
 * SPRING_APPLICATION_JSON={"spring.datasource.hikari.connection-init-sql":"SET lock_timeout = '3s'"}
 * (đừng đặt qua biến SPRING_DATASOURCE_HIKARI_...: binder làm pool khởi động sớm rồi báo "pool is sealed").
 */
@SpringBootTest
@AutoConfigureMockMvc
class WorkflowApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired NumberCounterRepository counters;
    @Autowired TransactionTemplate tx;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean CatalogClient catalog;
    @MockitoBean AccountClient accounts;
    @MockitoBean EmbedJobPublisher embedJobs;
    @Autowired AttachmentRepository attachments;
    @Value("${spring.datasource.url}") String datasourceUrl;

    static final int YEAR = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).getYear();

    enum User {
        OWNER(10, "EMPLOYEE", 1), COLLEAGUE(11, "EMPLOYEE", 1), MANAGER(30, "MANAGER", 1), MANAGER2(31, "MANAGER", 1),
        OTHER_MANAGER(40, "MANAGER", 2), ADMIN(1, "ADMIN", 9);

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
        when(catalog.docTypeSymbol(1L)).thenReturn(Optional.of("QĐ"));
        when(catalog.docTypeSymbol(2L)).thenReturn(Optional.of("CV"));
        for (User u : User.values()) account(u.id, u.role, u.dept, true);
    }

    private void account(long id, String role, long dept, boolean active) {
        when(accounts.find(id)).thenReturn(Optional.of(
                AccountInfo.newBuilder().setId(id).setUsername("user" + id).setRole(role).setDepartmentId(dept).setActive(active).build()));
    }

    @Test
    void participantsNameOnlyTheAccountsOfAVisibleDocument() throws Exception {
        long id = draft();
        submit(User.OWNER, id, User.MANAGER).andExpect(status().isOk());

        mvc.perform(as(User.OWNER, get("/api/documents/{id}/participants", id)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", containsInAnyOrder(10, 30)))
                .andExpect(jsonPath("$[*].name", containsInAnyOrder("user10", "user30")));
        mvc.perform(as(User.OTHER_MANAGER, get("/api/documents/{id}/participants", id)))
                .andExpect(status().isNotFound());
    }

    // ── Hỗ trợ ─────────────────────────────────────────────────────────────────

    private static MockHttpServletRequestBuilder as(User u, MockHttpServletRequestBuilder b) {
        return b.header("X-User-Id", u.id).header("X-User-Role", u.role).header("X-Department-Id", u.dept)
                .contentType(MediaType.APPLICATION_JSON);
    }

    private ResultActions act(User u, long id, String action, String json) throws Exception {
        var request = post("/api/documents/{id}/{action}", id, action);
        return mvc.perform(as(u, json == null ? request : request.content(json)));
    }

    private ResultActions submit(User u, long id, User approver) throws Exception {
        return act(u, id, "submit", "{\"approverId\":%d}".formatted(approver.id));
    }

    private static final String REASON = "{\"reason\":\"Sai căn cứ\"}";

    /** Dựng thẳng văn bản đơn vị 1 ở một trạng thái bất kỳ. */
    private Document doc(User owner, DocumentStatus status, Long approverId, long docTypeId) {
        return documents.save(Document.builder().direction(DocumentDirection.OUTGOING).docTypeId(docTypeId).summary("s")
                .urgencyId(2L).confidentialityId(3L).departmentId(1L).ownerId(owner.id).status(status)
                .currentApproverId(approverId).build());
    }

    private long draft() {
        return doc(User.OWNER, DocumentStatus.DRAFT, null, 1).getId();
    }

    private long approved(long docTypeId) {
        return doc(User.OWNER, DocumentStatus.PENDING_PUBLICATION, null, docTypeId).getId();
    }

    private Document incoming(DocumentStatus status, Long approverId) {
        Document d = doc(User.OWNER, status, approverId, 1);
        d.setDirection(DocumentDirection.INCOMING);
        return documents.save(d);
    }

    /** Bản INCOMING tạo trước khi API chặn direction này: không được đi tiếp tới số hiệu đi, chỉ kéo về. */
    @Test
    void legacyIncomingDocument_cannotMoveForwardInApproval() throws Exception {
        submit(User.OWNER, incoming(DocumentStatus.DRAFT, null).getId(), User.MANAGER).andExpect(status().isConflict());
        long awaiting = incoming(DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id).getId();
        act(User.MANAGER, awaiting, "approve", null).andExpect(status().isConflict());
        act(User.MANAGER, incoming(DocumentStatus.PENDING_PUBLICATION, null).getId(), "publish", null).andExpect(status().isConflict());
        assertThat(lastNumber(1)).isZero();

        act(User.MANAGER, awaiting, "reject", REASON).andExpect(status().isOk());
    }

    private Document reload(long id) {
        return documents.findById(id).orElseThrow();
    }

    private int lastNumber(long docTypeId) {
        return jdbc.queryForObject("select coalesce(max(last_number), 0) from number_counters where doc_type_id = ? and seq_year = ?",
                Integer.class, docTypeId, YEAR);
    }

    // ── Chờ tôi duyệt (US20, US21) ──────────────────────────────────────────────

    private ResultActions inbox(User u, String query) throws Exception {
        return mvc.perform(as(u, get("/api/documents/pending-approvals" + query)));
    }

    /** Đang chờ một đơn vị giữ lượt trong quy trình nhiều cấp; dựng thẳng nên không có lịch sử trình. */
    private long awaitingDepartment(User owner, long departmentId) {
        Document d = doc(owner, DocumentStatus.PENDING_PUBLICATION, null, 2);
        d.setCurrentApproverDepartmentId(departmentId);
        d.setApprovalStep(1);
        return documents.save(d).getId();
    }

    @Test
    void pendingApprovals_listsOnlyWhatTheCallerCanApprove() throws Exception {
        int named = (int) draft();
        submit(User.OWNER, named, User.MANAGER).andExpect(status().isOk());
        int otherDept = (int) awaitingDepartment(User.OWNER, 2);
        int ownByManager = (int) awaitingDepartment(User.MANAGER, 1); // không nằm trong hộp của chính người soạn
        approved(1);
        draft();

        inbox(User.MANAGER, "").andExpect(status().isOk())
                .andExpect(jsonPath("$.content[*].id").value(contains(named)))
                .andExpect(jsonPath("$.content[0].status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.content[0].submittedByName").value("user10"))
                .andExpect(jsonPath("$.content[0].submittedAt").exists())
                .andExpect(jsonPath("$.pendingCount").value(1));
        inbox(User.MANAGER2, "").andExpect(jsonPath("$.content[*].id").value(contains(ownByManager)));
        inbox(User.OTHER_MANAGER, "").andExpect(jsonPath("$.content[*].id").value(contains(otherDept)));
        inbox(User.ADMIN, "").andExpect(jsonPath("$.content[*].id").value(containsInAnyOrder(named, otherDept, ownByManager)));
        inbox(User.OWNER, "").andExpect(status().isForbidden());
    }

    @Test
    void pendingApprovals_latestSubmissionFirst_filtersAndPages() throws Exception {
        int createdFirst = (int) draft();
        int createdSecond = (int) draft();
        submit(User.OWNER, createdSecond, User.MANAGER).andExpect(status().isOk());
        submit(User.OWNER, createdFirst, User.MANAGER).andExpect(status().isOk());
        int otherType = (int) awaitingDepartment(User.OWNER, 1); // không có lịch sử: xếp theo ngày tạo

        inbox(User.MANAGER, "?size=2")
                .andExpect(jsonPath("$.content[*].id").value(contains(otherType, createdFirst)))
                .andExpect(jsonPath("$.totalElements").value(3))
                .andExpect(jsonPath("$.totalPages").value(2));
        inbox(User.MANAGER, "?size=2&page=1").andExpect(jsonPath("$.content[*].id").value(contains(createdSecond)));
        inbox(User.MANAGER, "?docTypeId=2")
                .andExpect(jsonPath("$.content[*].id").value(contains(otherType)))
                .andExpect(jsonPath("$.pendingCount").value(3));
        inbox(User.MANAGER, "?direction=INTERNAL")
                .andExpect(jsonPath("$.totalElements").value(0))
                .andExpect(jsonPath("$.totalPages").value(0))
                .andExpect(jsonPath("$.pendingCount").value(3));
        inbox(User.MANAGER, "?size=0").andExpect(status().isBadRequest());
        inbox(User.MANAGER, "?page=-1").andExpect(status().isBadRequest());
    }

    @Test
    void reviewers_areActiveManagersOfTheDepartment_exceptTheAuthor() throws Exception {
        when(accounts.listActive(1, "MANAGER")).thenReturn(List.of(
                AccountInfo.newBuilder().setId(30).setUsername("user30").build(),
                AccountInfo.newBuilder().setId(31).setUsername("user31").build()));
        String path = "/api/documents/{id}/workflow/reviewers";

        mvc.perform(as(User.OWNER, get(path, draft()))).andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(30, 31)))
                .andExpect(jsonPath("$[0].name").value("user30"));
        mvc.perform(as(User.MANAGER, get(path, doc(User.MANAGER, DocumentStatus.DRAFT, null, 1).getId())))
                .andExpect(jsonPath("$[*].id").value(contains(31)));
        mvc.perform(as(User.COLLEAGUE, get(path, draft()))).andExpect(status().isNotFound());
        mvc.perform(as(User.COLLEAGUE, get(path, approved(1)))).andExpect(status().isForbidden());
        mvc.perform(as(User.OWNER, get(path, approved(1)))).andExpect(status().isConflict());
    }

    @Test
    void reviewers_fallBackToDepartmentAdminsWhenTheAuthorIsTheOnlyManager() throws Exception {
        when(accounts.listActive(1, "ADMIN")).thenReturn(List.of(
                AccountInfo.newBuilder().setId(40).setUsername("user40").build()));
        long id = doc(User.MANAGER, DocumentStatus.DRAFT, null, 1).getId();

        mvc.perform(as(User.MANAGER, get("/api/documents/{id}/workflow/reviewers", id))).andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(40)));
    }

    // ── OpenAPI ────────────────────────────────────────────────────────────────

    @Test
    void openApi_hasWorkflowGroup_withResponseSchema() throws Exception {
        var result = mvc.perform(get("/v3/api-docs")).andExpect(status().isOk());
        for (String action : List.of("submit", "approve", "reject", "publish", "revoke")) {
            String op = "$.paths['/api/documents/{id}/" + action + "'].post";
            result.andExpect(jsonPath(op + ".tags[0]").value("Workflow"))
                    .andExpect(jsonPath(op + ".responses['200'].content").exists())
                    .andExpect(jsonPath(op + ".responses['409']").exists())
                    .andExpect(jsonPath(op + ".parameters[?(@.name=='caller')]").isEmpty());
        }
        result.andExpect(jsonPath("$.paths['/api/documents/{id}/history'].get.responses['200'].content").exists())
                .andExpect(jsonPath("$.components.schemas.HistoryResponse.properties.docNumberSnapshot").exists());
    }

    // ── Luồng đầy đủ ───────────────────────────────────────────────────────────

    @Test
    void fullFlow_submitApprovePublishRevokeRepublish_writesHistoryAtEveryStep() throws Exception {
        long id = draft();

        act(User.OWNER, id, "submit", "{\"approverId\":30,\"comment\":\"Kính trình\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.currentApproverId").value(30));

        act(User.MANAGER, id, "approve", "{\"comment\":\"Đồng ý\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.currentApproverId").doesNotExist())
                .andExpect(jsonPath("$.docNumber").doesNotExist());

        act(User.MANAGER, id, "publish", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PUBLISHED"))
                .andExpect(jsonPath("$.docNumber").value("1/" + YEAR + "/QĐ"))
                .andExpect(jsonPath("$.issueDate").value(LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).toString()));

        act(User.MANAGER, id, "revoke", REASON)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.revoked").value(true))
                .andExpect(jsonPath("$.docNumber").doesNotExist())
                .andExpect(jsonPath("$.issueDate").doesNotExist());

        // Công bố lại: số mới, số cũ không dùng lại, hết cờ thu hồi
        submit(User.OWNER, id, User.MANAGER).andExpect(status().isOk()).andExpect(jsonPath("$.revoked").value(true));
        act(User.MANAGER, id, "approve", null).andExpect(status().isOk());
        act(User.MANAGER, id, "publish", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.docNumber").value("2/" + YEAR + "/QĐ"))
                .andExpect(jsonPath("$.revoked").value(false));

        String first = "1/" + YEAR + "/QĐ", second = "2/" + YEAR + "/QĐ";
        assertThat(histories.findByDocumentIdOrderByIdAsc(id))
                .extracting(h -> Arrays.<Object>asList(h.getAction(), h.getFromStatus(), h.getToStatus(), h.getStepOrder(),
                        h.getActorId(), h.getComment(), h.getDocNumberSnapshot()))
                .containsExactly(
                        row(HistoryAction.SUBMIT, "DRAFT", "PENDING_PUBLICATION", 1, 10, "Kính trình", null),
                        row(HistoryAction.APPROVE, "PENDING_PUBLICATION", "PENDING_PUBLICATION", 1, 30, "Đồng ý", null),
                        row(HistoryAction.PUBLISH, "PENDING_PUBLICATION", "PUBLISHED", 1, 30, null, first),
                        row(HistoryAction.REVOKE, "PUBLISHED", "DRAFT", null, 30, "Sai căn cứ", first),
                        row(HistoryAction.SUBMIT, "DRAFT", "PENDING_PUBLICATION", 1, 10, null, null),
                        row(HistoryAction.APPROVE, "PENDING_PUBLICATION", "PENDING_PUBLICATION", 1, 30, null, null),
                        row(HistoryAction.PUBLISH, "PENDING_PUBLICATION", "PUBLISHED", 1, 30, null, second));

        mvc.perform(as(User.OWNER, get("/api/documents/" + id + "/history")))
                .andExpect(jsonPath("$[3].comment").value("Sai căn cứ"))
                .andExpect(jsonPath("$[3].docNumberSnapshot").value(first));
    }

    private static List<Object> row(HistoryAction action, String from, String to, Integer step, long actor, String comment, String number) {
        return Arrays.<Object>asList(action, DocumentStatus.valueOf(from), DocumentStatus.valueOf(to), step, actor, comment, number);
    }

    @Test
    void reject_returnsToDraft_ownerCanEditAndResubmit() throws Exception {
        long id = draft();
        submit(User.OWNER, id, User.MANAGER).andExpect(status().isOk());
        mvc.perform(as(User.OWNER, delete("/api/documents/" + id))).andExpect(status().isConflict()); // đang trình thì bị khóa

        act(User.MANAGER, id, "reject", REASON)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.currentApproverId").doesNotExist());

        assertThat(histories.findByDocumentIdOrderByIdAsc(id).getLast().getComment()).isEqualTo("Sai căn cứ");
        mvc.perform(as(User.OWNER, put("/api/documents/" + id)).content("""
                {"direction":"OUTGOING","docTypeId":1,"summary":"đã sửa","urgencyId":2,"confidentialityId":3}"""))
                .andExpect(status().isOk());
        submit(User.OWNER, id, User.MANAGER).andExpect(status().isOk());
    }

    @Test
    void rejectAndRevoke_requireReason_400() throws Exception {
        long pending = doc(User.OWNER, DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id, 1).getId();
        long published = doc(User.OWNER, DocumentStatus.PUBLISHED, null, 1).getId();

        for (String json : new String[]{null, "{}", "{\"reason\":\"  \"}", "{\"reason\":\"" + "x".repeat(1001) + "\"}"}) {
            act(User.MANAGER, pending, "reject", json).andExpect(status().isBadRequest());
            act(User.MANAGER, published, "revoke", json).andExpect(status().isBadRequest());
        }
        assertThat(reload(pending).getStatus()).isEqualTo(DocumentStatus.PENDING_PUBLICATION);
        assertThat(reload(published).getStatus()).isEqualTo(DocumentStatus.PUBLISHED);
        assertThat(histories.count()).isZero();
    }

    // ── Ma trận trạng thái ─────────────────────────────────────────────────────

    @Test
    void stateMatrix_onlyListedTransitionsAllowed_everythingElse409_andNothingChanges() throws Exception {
        Set<String> allowed = Set.of("DRAFT submit", "AWAITING approve", "AWAITING reject", "APPROVED reject", "APPROVED publish",
                "PUBLISHED revoke");
        for (String state : List.of("DRAFT", "AWAITING", "APPROVED", "PUBLISHED")) {
            for (String action : List.of("submit", "approve", "reject", "publish", "revoke")) {
                // MANAGER đủ quyền cho cả 5 thao tác (chỉ lúc duyệt thì người soạn phải là người khác): chỉ còn trạng thái quyết định
                DocumentStatus status = switch (state) {
                    case "DRAFT" -> DocumentStatus.DRAFT;
                    case "PUBLISHED" -> DocumentStatus.PUBLISHED;
                    default -> DocumentStatus.PENDING_PUBLICATION;
                };
                User owner = state.equals("AWAITING") && action.equals("approve") ? User.OWNER : User.MANAGER;
                long id = doc(owner, status, state.equals("AWAITING") ? User.MANAGER.id : null, 1).getId();
                String json = switch (action) {
                    case "submit" -> "{\"approverId\":31}";
                    case "reject", "revoke" -> REASON;
                    default -> null;
                };
                boolean ok = allowed.contains(state + " " + action);

                int code = act(User.MANAGER, id, action, json).andReturn().getResponse().getStatus();

                assertThat(code).as(state + " " + action).isEqualTo(ok ? 200 : 409);
                if (!ok) {
                    assertThat(reload(id).getStatus()).isEqualTo(status);
                    assertThat(histories.findByDocumentIdOrderByIdAsc(id)).isEmpty();
                }
            }
        }
    }

    // ── Quyền ──────────────────────────────────────────────────────────────────

    @Test
    void submit_onlyOwner() throws Exception {
        long id = draft();
        submit(User.COLLEAGUE, id, User.MANAGER).andExpect(status().isNotFound()); // bản thảo người khác
        submit(User.ADMIN, id, User.MANAGER).andExpect(status().isNotFound());
        long published = doc(User.OWNER, DocumentStatus.PUBLISHED, null, 1).getId();
        submit(User.COLLEAGUE, published, User.MANAGER).andExpect(status().isForbidden());
        assertThat(histories.count()).isZero();
    }

    @Test
    void submit_approverMustBeActiveAdminOrManagerOfSameDepartment() throws Exception {
        long id = draft();
        account(50, "MANAGER", 1, false);

        for (long bad : new long[]{999, 50, User.COLLEAGUE.id, User.OTHER_MANAGER.id}) {
            act(User.OWNER, id, "submit", "{\"approverId\":%d}".formatted(bad)).andExpect(status().isBadRequest());
        }
        act(User.OWNER, id, "submit", "{}").andExpect(status().isBadRequest());
        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.DRAFT);
        assertThat(histories.count()).isZero();

        submit(User.OWNER, id, User.ADMIN).andExpect(status().isOk()); // Admin khác đơn vị vẫn được
    }

    @Test
    void ownerCannotBeOwnApprover_butCanStillPullTheDocumentBack() throws Exception {
        long own = doc(User.MANAGER, DocumentStatus.DRAFT, null, 1).getId();
        submit(User.MANAGER, own, User.MANAGER).andExpect(status().isBadRequest());
        assertThat(reload(own).getStatus()).isEqualTo(DocumentStatus.DRAFT);
        submit(User.MANAGER, own, User.MANAGER2).andExpect(status().isOk());

        // Admin cũng không tự duyệt được văn bản của mình, kể cả khi người duyệt là người khác
        long byAdmin = doc(User.ADMIN, DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id, 1).getId();
        act(User.ADMIN, byAdmin, "approve", null).andExpect(status().isForbidden());
        act(User.ADMIN, byAdmin, "reject", REASON).andExpect(status().isOk());
    }

    @Test
    void submit_accountServiceDown_503_andStaysDraft() throws Exception {
        long id = draft();
        when(accounts.find(30)).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Account service unavailable"));

        submit(User.OWNER, id, User.MANAGER).andExpect(status().isServiceUnavailable());
        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.DRAFT);
    }

    @Test
    void approveReject_onlyCurrentApproverOrAdmin() throws Exception {
        long id = doc(User.OWNER, DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id, 1).getId();

        for (String action : new String[]{"approve", "reject"}) {
            act(User.OWNER, id, action, REASON).andExpect(status().isForbidden());
            act(User.COLLEAGUE, id, action, REASON).andExpect(status().isForbidden());
            act(User.MANAGER2, id, action, REASON).andExpect(status().isForbidden());      // Manager cùng đơn vị nhưng không giữ lượt
            act(User.OTHER_MANAGER, id, action, REASON).andExpect(status().isNotFound()); // đơn vị khác, không xem được
        }
        assertThat(histories.count()).isZero();

        act(User.ADMIN, id, "approve", null).andExpect(status().isOk()); // Admin gỡ được văn bản kẹt
    }

    @Test
    void approve_approverWhoMovedDepartmentOrLostRole_403() throws Exception {
        long id = doc(User.OWNER, DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id, 1).getId();

        mvc.perform(post("/api/documents/{id}/approve", id)
                .header("X-User-Id", 30).header("X-User-Role", "MANAGER").header("X-Department-Id", 2)).andExpect(status().isForbidden());
        mvc.perform(post("/api/documents/{id}/approve", id)
                .header("X-User-Id", 30).header("X-User-Role", "EMPLOYEE").header("X-Department-Id", 1)).andExpect(status().isForbidden());
    }

    @Test
    void publishAndRevoke_adminOrDepartmentManager() throws Exception {
        long approved = approved(1);
        long published = doc(User.OWNER, DocumentStatus.PUBLISHED, null, 1).getId();

        for (User u : new User[]{User.OWNER, User.COLLEAGUE}) {
            act(u, approved, "publish", null).andExpect(status().isForbidden());
            act(u, published, "revoke", REASON).andExpect(status().isForbidden());
        }
        act(User.OTHER_MANAGER, approved, "publish", null).andExpect(status().isNotFound());
        act(User.OTHER_MANAGER, published, "revoke", REASON).andExpect(status().isNotFound());
        assertThat(lastNumber(1)).isZero();

        assertThat(histories.count()).isZero();

        act(User.ADMIN, approved, "publish", null).andExpect(status().isOk());
        act(User.MANAGER2, published, "revoke", REASON).andExpect(status().isOk());
        act(User.ADMIN, approved, "revoke", REASON).andExpect(status().isOk()); // US23: Admin cũng thu hồi được
    }

    /** ai-service giữ bản sao quyền xem, nên thu hồi phải gửi lại ngay, không thì nội dung vẫn hỏi đáp được cho cả đơn vị. */
    @Test
    void everyTransition_resendsEmbeddingsSoAiServiceSeesNewPermissions() throws Exception {
        long id = draft();
        long attachmentId = attachments.save(Attachment.builder().documentId(id).fileGroupId("g").fileName("a.pdf").bucket("b")
                .storageKey("k").mimeType("application/pdf").fileSize(1L).uploadedBy(10L).ocrStatus(OcrStatus.DONE).build()).getId();

        submit(User.OWNER, id, User.MANAGER).andExpect(status().isOk());
        act(User.MANAGER, id, "approve", null).andExpect(status().isOk());
        act(User.MANAGER, id, "publish", null).andExpect(status().isOk());
        act(User.MANAGER, id, "revoke", REASON).andExpect(status().isOk());

        verify(embedJobs, times(4)).publishUpsert(attachmentId, id);
    }

    // ── Cấp số ─────────────────────────────────────────────────────────────────

    @Test
    void numbering_isSeparatePerDocType() throws Exception {
        for (var expected : List.of(Map.entry(1L, "1/" + YEAR + "/QĐ"), Map.entry(2L, "1/" + YEAR + "/CV"), Map.entry(1L, "2/" + YEAR + "/QĐ"))) {
            act(User.MANAGER, approved(expected.getKey()), "publish", null)
                    .andExpect(jsonPath("$.docNumber").value(expected.getValue()));
        }
    }

    @Test
    void numbering_continuesWithinYear_andRestartsEachYear() {
        assertThat(tx.<Integer>execute(s -> counters.next("ISSUE", 1, 2026))).isEqualTo(1);
        assertThat(tx.<Integer>execute(s -> counters.next("ISSUE", 1, 2026))).isEqualTo(2);
        assertThat(tx.<Integer>execute(s -> counters.next("ISSUE", 1, 2027))).isEqualTo(1);
        assertThatThrownBy(() -> counters.next("ISSUE", 1, 2026)).hasMessageContaining("transaction"); // không cho cấp số ngoài transaction
    }

    @Test
    void publish_categoryInactiveOrDown_noNumberConsumed() throws Exception {
        long id = approved(1);
        when(catalog.docTypeSymbol(1L)).thenReturn(Optional.empty());
        act(User.MANAGER, id, "publish", null).andExpect(status().isConflict());

        when(catalog.docTypeSymbol(1L)).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Category service unavailable"));
        act(User.MANAGER, id, "publish", null).andExpect(status().isServiceUnavailable());

        assertThat(lastNumber(1)).isZero();
        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.PENDING_PUBLICATION);
    }

    @Test
    void publish_isOneTransaction_failureAfterNumberingRollsEverythingBack() {
        Document squatter = doc(User.OWNER, DocumentStatus.PUBLISHED, null, 1);
        squatter.setDocNumber("1/" + YEAR + "/QĐ"); // chiếm sẵn số 1 để lần công bố sau vi phạm ràng buộc duy nhất lúc commit
        documents.save(squatter);
        long id = approved(1);

        assertThatThrownBy(() -> act(User.MANAGER, id, "publish", null))
                .satisfies(e -> assertThat(e.getMessage()).containsIgnoringCase("uq_documents_type_number"));

        assertThat(lastNumber(1)).isZero();
        assertThat(reload(id).getDocNumber()).isNull();
        assertThat(reload(id).getIssueDate()).isNull();
        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.PENDING_PUBLICATION);
        assertThat(histories.findByDocumentIdOrderByIdAsc(id)).isEmpty();
    }

    // ── Đồng thời ──────────────────────────────────────────────────────────────

    /** Thả tất cả cùng lúc, trả mã HTTP của từng request. */
    private List<Integer> publishInParallel(List<Long> ids) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(ids.size())) {
            List<Future<Integer>> futures = ids.stream().map(id -> pool.submit(() -> {
                start.await();
                return act(User.MANAGER, id, "publish", null).andReturn().getResponse().getStatus();
            })).toList();
            start.countDown();
            List<Integer> codes = new ArrayList<>();
            for (var f : futures) codes.add(f.get(60, TimeUnit.SECONDS));
            return codes;
        }
    }

    @Test
    void concurrent_20PublishRequests_noDuplicateAndNoGap() throws Exception {
        List<Long> ids = IntStream.range(0, 20).mapToObj(i -> approved(1)).toList(); // chưa có dòng counter: đúng ca khó nhất

        assertThat(publishInParallel(ids)).containsOnly(200);

        assertThat(ids).extracting(id -> reload(id).getDocNumber())
                .containsExactlyInAnyOrderElementsOf(IntStream.rangeClosed(1, 20).mapToObj(n -> n + "/" + YEAR + "/QĐ").toList());
        assertThat(lastNumber(1)).isEqualTo(20);
        assertThat(histories.count()).isEqualTo(20);
    }

    @Test
    void concurrent_sameDocument_publishedExactlyOnce() throws Exception {
        long id = approved(1);

        List<Integer> codes = publishInParallel(Collections.nCopies(20, id));

        assertThat(codes).containsOnly(200, 409);
        assertThat(codes).filteredOn(c -> c == 200).hasSize(1);
        assertThat(lastNumber(1)).isEqualTo(1);
        assertThat(histories.findByDocumentIdOrderByIdAsc(id)).hasSize(1);
    }

    /** Giữ khóa trong một transaction riêng cho tới khi được thả. */
    private AutoCloseable holdingInTransaction(Runnable work) throws InterruptedException {
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var pool = Executors.newSingleThreadExecutor();
        Future<?> holder = pool.submit(() -> tx.executeWithoutResult(s -> {
            work.run();
            locked.countDown();
            try {
                release.await(30, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                throw new IllegalStateException(e);
            }
        }));
        assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
        return () -> {
            release.countDown();
            holder.get(10, TimeUnit.SECONDS);
            pool.shutdown();
        };
    }

    @Test
    void concurrent_editWaitsForSubmit_insteadOfOverwritingIt() throws Exception {
        long id = draft();
        try (var pool = Executors.newSingleThreadExecutor()) {
            Future<Integer> edit;
            var submitting = holdingInTransaction(() -> {
                Document d = documents.lockById(id).orElseThrow();
                d.setStatus(DocumentStatus.PENDING_PUBLICATION);
                d.setCurrentApproverId(User.MANAGER.id);
                documents.flush();
            });
            try (submitting) {
                edit = pool.submit(() -> mvc.perform(as(User.OWNER, put("/api/documents/" + id)).content("""
                        {"direction":"OUTGOING","docTypeId":1,"summary":"sửa chen ngang","urgencyId":2,"confidentialityId":3}"""))
                        .andReturn().getResponse().getStatus());
                assertThatThrownBy(() -> edit.get(500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            }
            assertThat(edit.get(10, TimeUnit.SECONDS)).isEqualTo(409);
        }
        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.PENDING_PUBLICATION);
        assertThat(reload(id).getSummary()).isEqualTo("s");
    }

    @Test
    void documentLockedTooLong_503_andNothingChanges() throws Exception {
        long id = doc(User.OWNER, DocumentStatus.PENDING_PUBLICATION, User.MANAGER.id, 1).getId();

        try (var ignored = holdingInTransaction(() -> documents.lockById(id))) {
            act(User.MANAGER, id, "approve", null).andExpect(status().isServiceUnavailable());
        }

        assertThat(reload(id).getCurrentApproverId()).isEqualTo(User.MANAGER.id);
        assertThat(histories.count()).isZero();
    }

    @Test
    void publish_counterLockedTooLong_503_andStaysApproved() throws Exception {
        // H2 quay vòng và bỏ qua LOCK_TIMEOUT khi bên giữ khóa đã sửa dòng, nên ca này chỉ kiểm được trên PostgreSQL
        assumeTrue(datasourceUrl.startsWith("jdbc:postgresql"), "needs PostgreSQL");
        tx.executeWithoutResult(s -> counters.next("ISSUE", 1, YEAR));
        long id = approved(1);

        try (var ignored = holdingInTransaction(() -> counters.next("ISSUE", 1, YEAR))) {
            act(User.MANAGER, id, "publish", null).andExpect(status().isServiceUnavailable());
        }

        assertThat(reload(id).getStatus()).isEqualTo(DocumentStatus.PENDING_PUBLICATION);
        assertThat(reload(id).getDocNumber()).isNull();
    }

    // ── Sửa theo đợt rà soát ───────────────────────────────────────────────────

    @Test
    void reject_approvedButUnpublishedDocumentOfInactiveType_returnsToDraft() throws Exception {
        long id = approved(1);
        when(catalog.isActive(any(), anyLong())).thenReturn(false);
        when(catalog.docTypeSymbol(1L)).thenReturn(Optional.empty());
        act(User.MANAGER, id, "publish", null).andExpect(status().isConflict());
        act(User.COLLEAGUE, id, "reject", REASON).andExpect(status().isForbidden());

        act(User.MANAGER, id, "reject", REASON).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DRAFT"));
    }

    @Test
    void revoke_whileOcrIsRunningAgain_stillResendsTheAiPermissions() throws Exception {
        long id = doc(User.OWNER, DocumentStatus.PUBLISHED, null, 1).getId();
        long attachmentId = attachments.save(Attachment.builder().documentId(id).fileGroupId("g").fileName("a.pdf").bucket("b")
                .storageKey("k").mimeType("application/pdf").fileSize(1L).uploadedBy(10L)
                .ocrStatus(OcrStatus.PENDING).ocrText("chữ đã đọc lần trước").build()).getId();

        act(User.MANAGER, id, "revoke", REASON).andExpect(status().isOk());

        verify(embedJobs).publishUpsert(attachmentId, id);
    }
}
