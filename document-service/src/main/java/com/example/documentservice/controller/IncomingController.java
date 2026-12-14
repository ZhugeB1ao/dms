package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AssigneeResponse;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.IncomingCommandRequest;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.service.IncomingService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@Tag(name = "Incoming", description = """
        Công văn đến: NEW --assign--> ASSIGNED --accept--> PROCESSING --complete--> COMPLETED (sai thứ tự trả 409).
        Chưa COMPLETED thì assign lại được: quay về ASSIGNED, bản giao cũ giữ làm lịch sử (is_current = false).
        Manager của đơn vị đăng ký và giao; chỉ người được giao nhận và hoàn thành. Người xem được: Manager của đơn vị,
        người được giao, người đăng ký và ADMIN.""")
@RestController
@RequestMapping("/api/documents")
@RequiredArgsConstructor
public class IncomingController {
    private final IncomingService incoming;

    @Operation(summary = "Đăng ký công văn đến và cấp số đến (Manager). multipart: trường registration (JSON) và file scan tùy chọn")
    @ApiResponse(responseCode = "201", description = "Công văn ở trạng thái NEW", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Thiếu trường, danh mục/cơ quan gửi không hoạt động, hạn trước ngày nhận", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không phải Manager", content = @Content)
    @PostMapping(value = "/incoming/register", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public DocumentResponse register(Caller caller, @RequestParam("registration") String registration,
                                     @RequestParam(value = "file", required = false) MultipartFile file) {
        return incoming.register(caller, registration, file);
    }

    @Operation(summary = "Công văn đến được giao cho người gọi, lọc theo trạng thái và quá hạn")
    @GetMapping("/incoming/my-tasks")
    public PageResponse<DocumentResponse> myTasks(Caller caller,
                                                  @RequestParam(required = false) DocumentStatus status,
                                                  @RequestParam(defaultValue = "false") boolean overdueOnly,
                                                  @RequestParam(defaultValue = "0") @Min(0) int page,
                                                  @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return incoming.myTasks(caller, status, overdueOnly, page, size);
    }

    @Operation(summary = "Nhân viên đang hoạt động của đơn vị, để giao hoặc giao lại công văn chưa hoàn thành (Manager của đơn vị)")
    @GetMapping("/{id}/incoming/assignees")
    public List<AssigneeResponse> assignees(Caller caller, @PathVariable long id) {
        return incoming.assignees(caller, id);
    }

    @Operation(summary = "Giao (assign), nhận (accept) hoặc hoàn thành (complete) công văn đến")
    @ApiResponse(responseCode = "200", description = "Công văn sau thao tác", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Thiếu người nhận, hướng dẫn, kết quả hoặc hạn trước ngày nhận", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không phải Manager của đơn vị (giao) hoặc người được giao", content = @Content)
    @ApiResponse(responseCode = "409", description = "Sai thứ tự trạng thái", content = @Content)
    @PostMapping("/{id}/incoming/transition")
    public DocumentResponse transition(Caller caller, @PathVariable long id, @Valid @RequestBody IncomingCommandRequest command) {
        return incoming.transition(caller, id, command);
    }
}
