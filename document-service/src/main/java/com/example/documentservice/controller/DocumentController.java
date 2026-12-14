package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentFilter;
import com.example.documentservice.dto.DocumentRequest;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.HistoryResponse;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.dto.PendingApprovalsResponse;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.service.DocumentExportService;
import com.example.documentservice.service.DocumentService;
import com.example.documentservice.service.WorkflowService;
import com.example.documentservice.service.export.ExportFormat;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.springdoc.core.annotations.ParameterObject;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.List;

@Tag(name = "Documents", description = "Văn bản đến, đi, nội bộ. Mọi API cần đăng nhập (401). Văn bản không thuộc quyền xem của người gọi trả 404.")
@RestController
@RequestMapping("/api/documents")
@RequiredArgsConstructor
public class DocumentController {
    private final DocumentService documents;
    private final WorkflowService workflow;
    private final DocumentExportService exporter;

    @Operation(summary = "Danh sách và tìm kiếm văn bản (phân trang; mặc định mới nhất trước, đổi bằng sort và order); chỉ gồm văn bản người gọi được xem. "
            + "keyword tìm trong trích yếu, số hiệu, số đến, số ký hiệu gốc, cơ quan gửi và chữ OCR của tệp, "
            + "không phân biệt hoa thường và dấu tiếng Việt")
    @GetMapping
    public PageResponse<DocumentResponse> list(
            Caller caller,
            @ParameterObject @Valid DocumentFilter filter,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return documents.list(caller, filter, page, size);
    }

    @Operation(tags = "Workflow", summary = "Chờ tôi duyệt: văn bản người gọi (Admin, Manager) phê duyệt được, trình sau đứng trước")
    @ApiResponse(responseCode = "200", description = "Một trang của hộp duyệt", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "403", description = "Không phải Admin hoặc Manager", content = @Content)
    @GetMapping("/pending-approvals")
    public PendingApprovalsResponse pendingApprovals(
            Caller caller,
            @RequestParam(required = false) DocumentDirection direction,
            @RequestParam(required = false) Long docTypeId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size) {
        return workflow.pendingApprovals(caller, direction, docTypeId, page, size);
    }

    @Operation(summary = "Xuất kết quả tra cứu ra Excel (.xlsx) hoặc PDF (.pdf) theo bộ lọc hiện tại; tối đa 5.000 dòng, chỉ gồm văn bản người gọi được xem")
    @ApiResponse(responseCode = "200", description = "Tệp Excel hoặc PDF tải xuống")
    @ApiResponse(responseCode = "400", description = "Định dạng không hỗ trợ, bộ lọc không hợp lệ, hoặc kết quả vượt quá 5.000 dòng", content = @Content)
    @GetMapping("/export")
    public ResponseEntity<byte[]> export(
            Caller caller,
            @RequestParam(required = false) String format,
            @ParameterObject @Valid DocumentFilter filter) {
        DocumentExportService.ExportedFile file = exporter.export(caller, ExportFormat.fromParam(format), filter);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType(file.contentType()));
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename(file.fileName(), StandardCharsets.UTF_8)
                .build());
        headers.setCacheControl(CacheControl.noStore());
        return new ResponseEntity<>(file.bytes(), headers, HttpStatus.OK);
    }

    @Operation(summary = "Chi tiết văn bản")
    @ApiResponse(responseCode = "404", description = "Không có văn bản, đã xóa, hoặc người gọi không được xem", content = @Content)
    @GetMapping("/{id}")
    public DocumentResponse get(Caller caller, @PathVariable long id) {
        return documents.get(caller, id);
    }

    @Operation(summary = "Tạo bản thảo (status DRAFT). Owner và đơn vị lấy từ người gọi; loại văn bản, độ khẩn, độ mật phải là danh mục đang hoạt động")
    @ApiResponse(responseCode = "400", description = "Danh mục không tồn tại hoặc ngưng hoạt động, hồ sơ không tồn tại, direction là INCOMING (công văn đến chỉ tạo qua tiếp nhận), hoặc gửi cột công văn đến", content = @Content)
    @ApiResponse(responseCode = "503", description = "Không gọi được category-service", content = @Content)
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public DocumentResponse create(Caller caller, @Valid @RequestBody DocumentRequest req) {
        return documents.create(caller, req);
    }

    @Operation(summary = "Sửa bản thảo (thay toàn bộ các trường). Chỉ owner, và chỉ khi còn là DRAFT")
    @ApiResponse(responseCode = "400", description = "Như tạo bản thảo", content = @Content)
    @ApiResponse(responseCode = "403", description = "Xem được nhưng không phải owner", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không có văn bản hoặc không được xem", content = @Content)
    @ApiResponse(responseCode = "409", description = "Đã hoàn thành chờ công bố hoặc đã công bố", content = @Content)
    @PutMapping("/{id}")
    public DocumentResponse update(Caller caller, @PathVariable long id, @Valid @RequestBody DocumentRequest req) {
        return documents.update(caller, id, req);
    }

    @Operation(summary = "Xóa mềm bản thảo (đặt deleted_at). Chỉ owner, và chỉ khi còn là DRAFT")
    @ApiResponse(responseCode = "403", description = "Xem được nhưng không phải owner", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không có văn bản hoặc không được xem", content = @Content)
    @ApiResponse(responseCode = "409", description = "Đã hoàn thành chờ công bố hoặc đã công bố", content = @Content)
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Caller caller, @PathVariable long id) {
        documents.delete(caller, id);
    }

    @Operation(summary = "Lịch sử thay đổi của văn bản (cũ nhất trước): hành động, trạng thái trước/sau, người thực hiện, thời điểm")
    @ApiResponse(responseCode = "200", description = "Các dòng lịch sử", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "404", description = "Không có văn bản hoặc không được xem", content = @Content)
    @GetMapping("/{id}/history")
    public List<HistoryResponse> history(Caller caller, @PathVariable long id) {
        return documents.history(caller, id);
    }
}
