package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.ApprovalFlowRequest;
import com.example.documentservice.dto.ApprovalFlowResponse;
import com.example.documentservice.service.ApprovalFlowService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "Approval flows", description = """
        Duyệt nhiều cấp theo loại văn bản. Loại đã cấu hình: trình duyệt không cần approverId, mỗi lần approve chuyển lượt
        sang cấp kế tiếp, cấp cuối approve là cấp số và công bố luôn, reject ở bất kỳ cấp nào thì về DRAFT.
        Loại chưa cấu hình: quy trình một cấp như cũ.""")
@RestController
@RequestMapping("/api/documents/approval-flows/{docTypeId}")
@RequiredArgsConstructor
public class ApprovalFlowController {
    private final ApprovalFlowService flows;

    @Operation(summary = "Các cấp duyệt của loại văn bản (rỗng: quy trình một cấp)")
    @GetMapping
    public ApprovalFlowResponse get(Caller caller, @PathVariable long docTypeId) {
        return flows.get(docTypeId);
    }

    @Operation(summary = "Đặt các cấp duyệt (Admin), ghi đè cấu hình cũ. Văn bản đang duyệt dở không bị ảnh hưởng")
    @ApiResponse(responseCode = "200", description = "Cấu hình mới", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Cấp không hợp lệ, người duyệt không phải Manager/Admin đang hoạt động, đơn vị không có Manager", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không phải Admin", content = @Content)
    @PutMapping
    public ApprovalFlowResponse replace(Caller caller, @PathVariable long docTypeId, @Valid @RequestBody ApprovalFlowRequest request) {
        return flows.replace(caller, docTypeId, request.levels());
    }

    @Operation(summary = "Bỏ cấu hình (Admin): loại này quay về quy trình một cấp")
    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(Caller caller, @PathVariable long docTypeId) {
        flows.remove(caller, docTypeId);
    }
}
