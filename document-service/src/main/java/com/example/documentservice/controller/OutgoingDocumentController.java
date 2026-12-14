package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentLinkRequest;
import com.example.documentservice.dto.DocumentLinksResponse;
import com.example.documentservice.dto.DocumentRecipientResponse;
import com.example.documentservice.dto.DocumentReplyLinkResponse;
import com.example.documentservice.dto.MarkSentRequest;
import com.example.documentservice.dto.RecipientRequest;
import com.example.documentservice.service.OutgoingDocumentService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@Tag(name = "Outgoing", description = "Nơi nhận công văn đi (phòng ban nội bộ hoặc cơ quan ngoài) và liên kết trả lời công văn đến.")
@RestController
@RequestMapping("/api/documents/{id}")
@RequiredArgsConstructor
@ApiResponse(responseCode = "401", description = "Chưa đăng nhập", content = @Content)
@ApiResponse(responseCode = "404", description = "Không có văn bản, đã xóa, hoặc người gọi không được xem", content = @Content)
public class OutgoingDocumentController {
    private final OutgoingDocumentService outgoing;

    @Operation(summary = "Danh sách nơi nhận của công văn đi")
    @ApiResponse(responseCode = "200", description = "Danh sách nơi nhận", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Văn bản không phải hướng OUTGOING", content = @Content)
    @GetMapping("/recipients")
    public List<DocumentRecipientResponse> listRecipients(Caller caller, @PathVariable long id) {
        return outgoing.listRecipients(caller, id);
    }

    @Operation(summary = "Thêm nơi nhận công văn đi (chọn đúng một phòng ban nội bộ hoặc cơ quan ngoài)")
    @ApiResponse(responseCode = "201", description = "Đã thêm nơi nhận", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Sai hướng văn bản, thiếu/trùng đối tượng nhận, hoặc danh mục ngưng hoạt động", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền cập nhật công văn đi", content = @Content)
    @ApiResponse(responseCode = "409", description = "Trạng thái không cho phép hoặc trùng nơi nhận", content = @Content)
    @ApiResponse(responseCode = "503", description = "Không gọi được department/organization/category-service", content = @Content)
    @PostMapping("/recipients")
    @ResponseStatus(HttpStatus.CREATED)
    public DocumentRecipientResponse addRecipient(Caller caller, @PathVariable long id, @RequestBody RecipientRequest req) {
        return outgoing.addRecipient(caller, id, req);
    }

    @Operation(summary = "Cập nhật nơi nhận chưa gửi của công văn đi")
    @ApiResponse(responseCode = "200", description = "Nơi nhận sau cập nhật", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Dữ liệu nơi nhận không hợp lệ", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền cập nhật công văn đi", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không tìm thấy văn bản hoặc nơi nhận", content = @Content)
    @ApiResponse(responseCode = "409", description = "Nơi nhận đã gửi hoặc trùng nơi nhận", content = @Content)
    @ApiResponse(responseCode = "503", description = "Không gọi được department/organization/category-service", content = @Content)
    @PutMapping("/recipients/{recipientId}")
    public DocumentRecipientResponse updateRecipient(
            Caller caller,
            @PathVariable long id,
            @PathVariable long recipientId,
            @RequestBody RecipientRequest req) {
        return outgoing.updateRecipient(caller, id, recipientId, req);
    }

    @Operation(summary = "Xóa nơi nhận chưa gửi của công văn đi")
    @ApiResponse(responseCode = "204", description = "Đã xóa nơi nhận")
    @ApiResponse(responseCode = "403", description = "Không có quyền cập nhật công văn đi", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không tìm thấy văn bản hoặc nơi nhận", content = @Content)
    @ApiResponse(responseCode = "409", description = "Nơi nhận đã gửi", content = @Content)
    @DeleteMapping("/recipients/{recipientId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeRecipient(Caller caller, @PathVariable long id, @PathVariable long recipientId) {
        outgoing.removeRecipient(caller, id, recipientId);
    }

    @Operation(summary = "Đánh dấu nơi nhận đã gửi (chỉ khi công văn đi đã PUBLISHED)")
    @ApiResponse(responseCode = "200", description = "Nơi nhận đã chuyển trạng thái SENT", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Ngày gửi không hợp lệ", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền cập nhật công văn đi", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không tìm thấy văn bản hoặc nơi nhận", content = @Content)
    @ApiResponse(responseCode = "409", description = "Văn bản chưa PUBLISHED hoặc nơi nhận đã được đánh dấu gửi", content = @Content)
    @PatchMapping("/recipients/{recipientId}/sent")
    public DocumentRecipientResponse markRecipientSent(
            Caller caller,
            @PathVariable long id,
            @PathVariable long recipientId,
            @RequestBody(required = false) MarkSentRequest req) {
        return outgoing.markRecipientSent(caller, id, recipientId, req == null ? null : req.sentDate());
    }

    @Operation(summary = "Danh sách liên kết trả lời (repliedTo cho công văn đi, repliedBy cho công văn đến)")
    @ApiResponse(responseCode = "200", description = "Các liên kết mà người gọi được quyền xem", useReturnTypeSchema = true)
    @GetMapping("/links")
    public DocumentLinksResponse listLinks(Caller caller, @PathVariable long id) {
        return outgoing.listLinks(caller, id);
    }

    @Operation(summary = "Liên kết công văn đi trả lời công văn đến")
    @ApiResponse(responseCode = "201", description = "Đã tạo liên kết REPLY", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Sai linkType, tự liên kết, hoặc văn bản đích không phải INCOMING", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không có quyền sửa công văn đi hoặc xem văn bản đến đích", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không tìm thấy văn bản nguồn hoặc đích", content = @Content)
    @ApiResponse(responseCode = "409", description = "Liên kết REPLY đã tồn tại", content = @Content)
    @PostMapping("/links")
    @ResponseStatus(HttpStatus.CREATED)
    public DocumentReplyLinkResponse addReplyLink(
            Caller caller,
            @PathVariable long id,
            @RequestBody DocumentLinkRequest req) {
        return outgoing.addReplyLink(caller, id, req);
    }

    @Operation(summary = "Gỡ liên kết trả lời của công văn đi")
    @ApiResponse(responseCode = "204", description = "Đã gỡ liên kết")
    @ApiResponse(responseCode = "403", description = "Không có quyền cập nhật công văn đi", content = @Content)
    @ApiResponse(responseCode = "404", description = "Không tìm thấy văn bản hoặc liên kết", content = @Content)
    @DeleteMapping("/links/{linkId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeReplyLink(Caller caller, @PathVariable long id, @PathVariable long linkId) {
        outgoing.removeReplyLink(caller, id, linkId);
    }
}
