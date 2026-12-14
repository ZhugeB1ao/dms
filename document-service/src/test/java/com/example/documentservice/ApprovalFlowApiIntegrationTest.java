package com.example.documentservice;

import com.example.accountservice.grpc.AccountInfo;
import com.example.documentservice.client.AccountClient;
import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.entity.ApprovalStep;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.ApprovalStepRepository;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentHistoryRepository;
import com.example.documentservice.repository.DocumentRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** BE-8 (US30): cấu hình cấp duyệt theo loại văn bản và chạy quy trình nhiều cấp. */
@SpringBootTest
@AutoConfigureMockMvc
class ApprovalFlowApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired DocumentRepository documents;
    @Autowired DocumentHistoryRepository histories;
    @Autowired AttachmentRepository attachments;
    @MockitoSpyBean ApprovalStepRepository steps;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean CatalogClient catalog;
    @MockitoBean AccountClient accounts;
    @MockitoBean EmbedJobPublisher embedJobs;

    private static final long TYPE = 61; // loại riêng, không đụng các test khác dùng chung DB
    private static final int YEAR = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).getYear();
    private static final String FLOW = "/api/documents/approval-flows/" + TYPE;

    enum User {
        OWNER(10, "EMPLOYEE", 1), MANAGER1(30, "MANAGER", 1), SPECIALIST(50, "MANAGER", 3), MANAGER2(40, "MANAGER", 2),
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
        steps.deleteAll();
        histories.deleteAll();
        attachments.deleteAll();
        documents.deleteAll();
        jdbc.update("delete from number_counters where doc_type_id = ?", TYPE);
        when(catalog.isActive(any(), anyLong())).thenReturn(true);
        when(catalog.docTypeSymbol(TYPE)).thenReturn(Optional.of("QĐ"));
        for (User u : User.values()) {
            when(accounts.find(u.id)).thenReturn(Optional.of(info(u)));
        }
        when(accounts.listActive(1, "MANAGER")).thenReturn(List.of(info(User.MANAGER1)));
        when(accounts.listActive(2, "MANAGER")).thenReturn(List.of(info(User.MANAGER2)));
    }

    @AfterEach
    void removeConfiguredFlows() {
        steps.deleteAll();
    }

    private static AccountInfo info(User u) {
        return AccountInfo.newBuilder().setId(u.id).setUsername(u.name()).setRole(u.role).setDepartmentId(u.dept).setActive(true).build();
    }

    private static <B extends AbstractMockHttpServletRequestBuilder<B>> B as(User u, B b) {
        return b.header("X-User-Id", u.id).header("X-User-Role", u.role).header("X-Department-Id", u.dept);
    }

    private ResultActions configure(User u, String levels) throws Exception {
        return mvc.perform(as(u, put(FLOW)).contentType(MediaType.APPLICATION_JSON).content("{\"levels\":[" + levels + "]}"));
    }

    private static final String THREE_LEVELS = "{\"departmentId\":1},{\"userId\":50},{\"departmentId\":2}";

    private long draft() {
        return draft(User.OWNER);
    }

    private long draft(User owner) {
        return documents.save(Document.builder().direction(DocumentDirection.OUTGOING).docTypeId(TYPE).summary("s").urgencyId(2L)
                .confidentialityId(3L).departmentId(1L).ownerId(owner.id).status(DocumentStatus.DRAFT).build()).getId();
    }

    private ResultActions act(User u, long id, String action, String body) throws Exception {
        var request = as(u, post("/api/documents/{id}/" + action, id));
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(body);
        return mvc.perform(request);
    }

    private ResultActions submit(long id) throws Exception {
        return act(User.OWNER, id, "submit", "{}");
    }

    private List<String> history(long id) {
        return histories.findByDocumentIdOrderByIdAsc(id).stream().map(h -> h.getAction() + ":" + h.getStepOrder() + ":" + h.getActorId()).toList();
    }

    @Test
    void onlyAdminConfigures_andLevelsMustBeValid() throws Exception {
        configure(User.MANAGER1, THREE_LEVELS).andExpect(status().isForbidden());
        mvc.perform(as(User.MANAGER1, delete(FLOW))).andExpect(status().isForbidden());
        for (String bad : new String[]{"", "{}", "{\"userId\":50,\"departmentId\":1}", "{\"userId\":999}", "{\"userId\":10}", "{\"departmentId\":7}", "null"}) {
            configure(User.ADMIN, bad).andExpect(status().isBadRequest());
        }
        when(catalog.isActive(CatalogClient.Type.DOC_TYPE, TYPE)).thenReturn(false);
        configure(User.ADMIN, THREE_LEVELS).andExpect(status().isBadRequest());
        assertThat(steps.count()).isZero();

        when(catalog.isActive(CatalogClient.Type.DOC_TYPE, TYPE)).thenReturn(true);
        configure(User.ADMIN, THREE_LEVELS).andExpect(status().isOk()).andExpect(jsonPath("$.levels.length()").value(3));
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk()); // ghi đè, không cộng dồn
        mvc.perform(as(User.OWNER, get(FLOW)))
                .andExpect(jsonPath("$.docTypeId").value(TYPE))
                .andExpect(jsonPath("$.levels.length()").value(1))
                .andExpect(jsonPath("$.levels[0].userId").value(50));
        mvc.perform(as(User.ADMIN, delete(FLOW))).andExpect(status().isNoContent());
        mvc.perform(as(User.OWNER, get(FLOW))).andExpect(jsonPath("$.levels.length()").value(0));
    }

    @Test
    void reviewers_withAFlow_areTheHoldersOfTheFirstLevel() throws Exception {
        configure(User.ADMIN, "{\"userId\":50},{\"departmentId\":2}").andExpect(status().isOk());
        mvc.perform(as(User.OWNER, get("/api/documents/{id}/workflow/reviewers", draft())))
                .andExpect(jsonPath("$[*].id").value(org.hamcrest.Matchers.contains(50)))
                .andExpect(jsonPath("$[0].name").value("SPECIALIST"));
    }

    @Test
    void eachApprovalPassesTheTurn_lastLevelIssuesNumberAndPublishes() throws Exception {
        configure(User.ADMIN, THREE_LEVELS).andExpect(status().isOk());
        long id = draft();

        submit(id).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.approvalStep").value(1))
                .andExpect(jsonPath("$.currentApproverDepartmentId").value(1));
        act(User.SPECIALIST, id, "approve", null).andExpect(status().isNotFound()); // chưa tới lượt thì chưa được xem
        act(User.OWNER, id, "approve", null).andExpect(status().isForbidden());

        act(User.MANAGER1, id, "approve", null).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING_PUBLICATION"))
                .andExpect(jsonPath("$.approvalStep").value(2))
                .andExpect(jsonPath("$.currentApproverId").value(50))
                .andExpect(jsonPath("$.docNumber").doesNotExist());
        act(User.MANAGER1, id, "approve", null).andExpect(status().isForbidden());
        act(User.MANAGER1, id, "publish", null).andExpect(status().isConflict()); // không được nhảy cóc

        mvc.perform(as(User.SPECIALIST, get("/api/documents"))).andExpect(jsonPath("$.content[0].id").value(id));
        act(User.SPECIALIST, id, "approve", null).andExpect(status().isOk()).andExpect(jsonPath("$.approvalStep").value(3));
        act(User.MANAGER2, id, "approve", null).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PUBLISHED"))
                .andExpect(jsonPath("$.docNumber").value("1/" + YEAR + "/QĐ"))
                .andExpect(jsonPath("$.approvalStep").doesNotExist())
                .andExpect(jsonPath("$.currentApproverDepartmentId").doesNotExist());

        assertThat(history(id)).containsExactly("SUBMIT:1:10", "APPROVE:1:30", "APPROVE:2:50", "APPROVE:3:40", "PUBLISH:3:40");
        assertThat(steps.findByDocumentIdOrderByStepOrder(id)).isEmpty();
    }

    @Test
    void rejectAtAnyLevel_returnsToDraft_andResubmitStartsAtLevelOne() throws Exception {
        configure(User.ADMIN, THREE_LEVELS).andExpect(status().isOk());
        long id = draft();
        submit(id);
        act(User.MANAGER1, id, "approve", null).andExpect(status().isOk());

        act(User.SPECIALIST, id, "reject", "{\"reason\":\"Sai mẫu\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.approvalStep").doesNotExist())
                .andExpect(jsonPath("$.currentApproverId").doesNotExist());

        submit(id).andExpect(jsonPath("$.approvalStep").value(1)).andExpect(jsonPath("$.currentApproverDepartmentId").value(1));
        assertThat(history(id)).contains("REJECT:2:50");
    }

    @Test
    void singleLevelFlow_publishesOnApproval_andAdminMayActForTheApprover() throws Exception {
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk());
        long id = draft();
        submit(id).andExpect(jsonPath("$.currentApproverId").value(50));
        act(User.ADMIN, id, "approve", null).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PUBLISHED"));
    }

    @Test
    void changingTheConfiguration_doesNotTouchDocumentsAlreadyInReview() throws Exception {
        configure(User.ADMIN, THREE_LEVELS).andExpect(status().isOk());
        long id = draft();
        submit(id);
        mvc.perform(as(User.ADMIN, delete(FLOW))).andExpect(status().isNoContent());

        act(User.MANAGER1, id, "approve", null).andExpect(jsonPath("$.approvalStep").value(2));
    }

    @Test
    void levelThatOnlyTheOwnerCouldApprove_400_atSubmit() throws Exception {
        long id = draft(User.MANAGER1);
        // cấp chỉ định đúng người soạn, và cấp phòng ban mà người soạn là Manager duy nhất
        for (String levels : new String[]{"{\"userId\":50},{\"userId\":30}", "{\"departmentId\":2},{\"departmentId\":1}"}) {
            configure(User.ADMIN, levels).andExpect(status().isOk());
            act(User.MANAGER1, id, "submit", "{}").andExpect(status().isBadRequest());
        }
        assertThat(history(id)).isEmpty();
        assertThat(documents.findById(id).orElseThrow().getStatus()).isEqualTo(DocumentStatus.DRAFT);
    }

    @Test
    void namedApproverNoLongerAbleToApprove_400_atSubmit() throws Exception {
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk());
        long id = draft();
        // sau khi cấu hình: bị khóa, bị hạ xuống Employee, hoặc đã xóa
        for (Optional<AccountInfo> now : List.of(
                Optional.of(info(User.SPECIALIST).toBuilder().setActive(false).build()),
                Optional.of(info(User.SPECIALIST).toBuilder().setRole("EMPLOYEE").build()),
                Optional.<AccountInfo>empty())) {
            when(accounts.find(50L)).thenReturn(now);
            submit(id).andExpect(status().isBadRequest());
        }
        assertThat(history(id)).isEmpty();
    }

    @Test
    void ownerHoldingTheTurn_cannotApproveOwnDocument() throws Exception {
        // phòng 1 còn một Manager khác nên trình được, nhưng người soạn vẫn không tự duyệt
        when(accounts.listActive(1, "MANAGER")).thenReturn(List.of(info(User.MANAGER1),
                AccountInfo.newBuilder().setId(31).setRole("MANAGER").setDepartmentId(1).setActive(true).build()));
        configure(User.ADMIN, "{\"departmentId\":1}").andExpect(status().isOk());
        long id = draft(User.MANAGER1);
        act(User.MANAGER1, id, "submit", "{}").andExpect(status().isOk());

        act(User.MANAGER1, id, "approve", null).andExpect(status().isForbidden());
        act(User.ADMIN, id, "approve", null).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PUBLISHED"));
    }

    @Test
    void configuredApproverDemotedToEmployee_cannotApprove() throws Exception {
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk());
        long id = draft();
        submit(id);

        mvc.perform(post("/api/documents/{id}/approve", id)
                .header("X-User-Id", 50).header("X-User-Role", "EMPLOYEE").header("X-Department-Id", 3))
                .andExpect(status().isForbidden());
    }

    @Test
    void levelsShrinkWhileApproving_409_insteadOfPublishingWithoutSymbol() throws Exception {
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk());
        long id = draft();
        submit(id);
        // Lúc đọc ngoài transaction còn thấy cấp 2, vào transaction thì không còn (bị từ chối, sửa cấu hình, trình lại xen giữa)
        doReturn(Optional.of(new ApprovalStep()), Optional.empty()).when(steps).findByDocumentIdAndStepOrder(id, 2);

        act(User.SPECIALIST, id, "approve", null).andExpect(status().isConflict());
        assertThat(history(id)).containsExactly("SUBMIT:1:10");

        act(User.SPECIALIST, id, "approve", null).andExpect(status().isOk())
                .andExpect(jsonPath("$.docNumber").value("1/" + YEAR + "/QĐ"));
    }

    @Test
    void lastLevelWithInactiveDocumentType_409_andNothingChanges() throws Exception {
        configure(User.ADMIN, "{\"userId\":50}").andExpect(status().isOk());
        long id = draft();
        submit(id);
        when(catalog.docTypeSymbol(TYPE)).thenReturn(Optional.empty());

        act(User.SPECIALIST, id, "approve", null).andExpect(status().isConflict());

        assertThat(documents.findById(id).orElseThrow().getCurrentApproverId()).isEqualTo(50);
        assertThat(history(id)).containsExactly("SUBMIT:1:10");
    }
}
