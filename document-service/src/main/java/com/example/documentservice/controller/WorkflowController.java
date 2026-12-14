package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.ApproveRequest;
import com.example.documentservice.dto.AssigneeResponse;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.ReasonRequest;
import com.example.documentservice.dto.ReviewerResponse;
import com.example.documentservice.dto.SubmitRequest;
import com.example.documentservice.service.WorkflowService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Tag(name = "Workflow", description = """
        Quy trình duyệt, cấp số và công bố. Ma trận trạng thái (thao tác khác trả 409):
        DRAFT --submit--> PENDING_PUBLICATION (currentApproverId có giá trị: chờ duyệt);
        chờ duyệt --approve--> PENDING_PUBLICATION (currentApproverId = null: đã duyệt, chờ công bố);
        chờ duyệt --reject--> DRAFT;
        đã duyệt --publish--> PUBLISHED;
        PUBLISHED --revoke--> DRAFT (revoked = true).
        Loại văn bản đã cấu hình nhiều cấp (xem Approval flows): approve chuyển lượt sang cấp kế tiếp, cấp cuối duyệt là PUBLISHED luôn.
        Mọi bước ghi một dòng ở GET /api/documents/{id}/history. "Quyền đơn vị" = ADMIN, hoặc MANAGER của đơn vị ban hành.""")
@RestController
@RequestMapping("/api/documents/{id}")
@RequiredArgsConstructor
@ApiResponse(responseCode = "200", description = "Văn bản sau thao tác", useReturnTypeSchema = true)
@ApiResponse(responseCode = "401", description = "Chưa đăng nhập", content = @Content)
@ApiResponse(responseCode = "404", description = "Không có văn bản, đã xóa, hoặc người gọi không được xem", content = @Content)
public class WorkflowController {
    private final WorkflowService workflow;

    @Operation(summary = "Người chọn được làm người duyệt khi trình (chủ văn bản, khi còn là bản thảo). Đã cấu hình nhiều cấp thì là người giữ cấp 1")
    @ApiResponse(responseCode = "200", description = "Người duyệt chọn được, rỗng nếu đơn vị chưa có ai khác duyệt được", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "403", description = "Không phải chủ sở hữu", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản không còn là bản thảo", content = @Content)
    @GetMapping("/workflow/reviewers")
    public List<ReviewerResponse> reviewers(Caller caller, @PathVariable long id) {
        return workflow.reviewers(caller, id);
    }

    @Operation(summary = "Tên đăng nhập của các tài khoản xuất hiện trên văn bản (người soạn, người duyệt, người được giao, người thao tác)")
    @ApiResponse(responseCode = "200", description = "Danh sách id và tên", useReturnTypeSchema = true)
    @GetMapping("/participants")
    public List<AssigneeResponse> participants(Caller caller, @PathVariable long id) {
        return workflow.participants(caller, id);
    }

    @Operation(summary = "Trình duyệt: chủ sở hữu gửi bản thảo cho người duyệt; văn bản bị khóa sửa/xóa")
    @ApiResponse(responseCode = "400", description = "approverId không phải ADMIN hoặc MANAGER của đơn vị ban hành đang hoạt động, là chính người trình, quy trình có cấp mà ngoài người trình không còn ai duyệt được, hoặc body sai", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không phải chủ sở hữu", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản không còn là bản thảo, hoặc là công văn đến", content = @Content)
    @ApiResponse(responseCode = "503", description = "Không gọi được account-service, hoặc văn bản đang bận, thử lại", content = @Content)
    @PostMapping("/submit")
    public DocumentResponse submit(Caller caller, @PathVariable long id, @Valid @RequestBody SubmitRequest req) {
        return workflow.submit(caller, id, req.approverId(), req.comment());
    }

    @Operation(summary = "Phê duyệt (người đang giữ lượt duyệt, hoặc ADMIN). Ý kiến không bắt buộc. Một cấp: sau đó gọi publish để cấp số; nhiều cấp: cấp cuối duyệt là công bố luôn")
    @ApiResponse(responseCode = "403", description = "Không có quyền đơn vị, không phải người đang giữ lượt duyệt, hoặc là người soạn văn bản", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản không ở trạng thái chờ duyệt, hoặc là công văn đến", content = @Content)
    @ApiResponse(responseCode = "503", description = "Văn bản đang bận, thử lại", content = @Content)
    @PostMapping("/approve")
    public DocumentResponse approve(Caller caller, @PathVariable long id, @Valid @RequestBody(required = false) ApproveRequest req) {
        return workflow.approve(caller, id, req == null ? null : req.comment());
    }

    @Operation(summary = "Từ chối kèm lý do bắt buộc (người đang giữ lượt duyệt, hoặc ADMIN); văn bản về DRAFT và sửa được lại. Đã duyệt mà chưa công bố thì Admin hoặc Manager của đơn vị ban hành trả về được")
    @ApiResponse(responseCode = "400", description = "Thiếu lý do", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền đơn vị, hoặc không phải người đang giữ lượt duyệt", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản không ở trạng thái chờ duyệt", content = @Content)
    @ApiResponse(responseCode = "503", description = "Văn bản đang bận, thử lại", content = @Content)
    @PostMapping("/reject")
    public DocumentResponse reject(Caller caller, @PathVariable long id, @Valid @RequestBody ReasonRequest req) {
        return workflow.reject(caller, id, req.reason());
    }

    @Operation(summary = "Cấp số và công bố (quyền đơn vị). Số hiệu {số}/{năm}/{ký hiệu loại}, tăng theo loại văn bản và năm, không trùng, không dùng lại")
    @ApiResponse(responseCode = "403", description = "Không có quyền đơn vị", content = @Content)
    @ApiResponse(responseCode = "409", description = "Chưa được duyệt, đã công bố, là công văn đến, hoặc loại văn bản ngưng hoạt động", content = @Content)
    @ApiResponse(responseCode = "503", description = "Không gọi được category-service, hoặc bộ đếm đang bận, thử lại", content = @Content)
    @PostMapping("/publish")
    public DocumentResponse publish(Caller caller, @PathVariable long id) {
        return workflow.publish(caller, id);
    }

    @Operation(summary = "Thu hồi văn bản đã công bố, lý do bắt buộc (quyền đơn vị). Về DRAFT, revoked = true, gỡ số hiệu (số cũ lưu ở history)")
    @ApiResponse(responseCode = "400", description = "Thiếu lý do", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền đơn vị", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản chưa công bố", content = @Content)
    @ApiResponse(responseCode = "503", description = "Văn bản đang bận, thử lại", content = @Content)
    @PostMapping("/revoke")
    public DocumentResponse revoke(Caller caller, @PathVariable long id, @Valid @RequestBody ReasonRequest req) {
        return workflow.revoke(caller, id, req.reason());
    }
}
