package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AttachmentImageResponse;
import com.example.documentservice.dto.AttachmentOcrResponse;
import com.example.documentservice.dto.OcrAttachmentSummaryResponse;
import com.example.documentservice.dto.PageResponse;
import com.example.documentservice.service.AttachmentImageService;
import com.example.documentservice.service.OcrApiService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@Tag(name = "OCR", description = "Chạy OCR theo yêu cầu trên tệp đính kèm scan (PDF, PNG, JPEG, WEBP) qua RabbitMQ.")
@Validated
@RestController
@RequestMapping("/api/documents")
@RequiredArgsConstructor
public class OcrController {
    private final OcrApiService ocrApiService;
    private final AttachmentImageService images;

    @Operation(summary = "Các hình OCR tách được từ tệp đính kèm, kèm presigned URL để xem và tải")
    @ApiResponse(responseCode = "404", description = "Không có văn bản, không có tệp, hoặc không được xem", content = @Content)
    @GetMapping("/{documentId}/attachments/{attachmentId}/images")
    public List<AttachmentImageResponse> listImages(
            Caller caller,
            @PathVariable long documentId,
            @PathVariable long attachmentId) {
        return images.list(caller, documentId, attachmentId);
    }

    @Operation(summary = "Đưa tệp đính kèm vào hàng đợi chạy OCR nền (không tự chạy khi upload)")
    @ApiResponse(responseCode = "202", description = "Accepted")
    @ApiResponse(responseCode = "404", description = "Không có văn bản, không có tệp, hoặc không được xem", content = @Content)
    @ApiResponse(responseCode = "409", description = "OCR đang chạy hoặc tệp không phải phiên bản hiện hành", content = @Content)
    @ApiResponse(responseCode = "413", description = "Dung lượng tệp vượt giới hạn OCR", content = @Content)
    @ApiResponse(responseCode = "415", description = "Định dạng tệp không hỗ trợ OCR", content = @Content)
    @ApiResponse(responseCode = "503", description = "RabbitMQ không khả dụng", content = @Content)
    @PostMapping("/{documentId}/attachments/{attachmentId}/ocr")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public AttachmentOcrResponse triggerOcr(
            Caller caller,
            @PathVariable long documentId,
            @PathVariable long attachmentId) {
        return ocrApiService.triggerOcr(caller, documentId, attachmentId);
    }

    @Operation(summary = "Lấy trạng thái và nội dung văn bản OCR của tệp đính kèm")
    @ApiResponse(responseCode = "404", description = "Không có văn bản, không có tệp, hoặc không được xem", content = @Content)
    @GetMapping("/{documentId}/attachments/{attachmentId}/ocr")
    public AttachmentOcrResponse getOcr(
            Caller caller,
            @PathVariable long documentId,
            @PathVariable long attachmentId) {
        return ocrApiService.getOcr(caller, documentId, attachmentId);
    }

    @Operation(summary = "Danh sách tệp scan (phiên bản hiện hành) thuộc các văn bản người gọi được xem để quản lý/chạy OCR")
    @ApiResponse(responseCode = "400", description = "Tham số status không hợp lệ", content = @Content)
    @GetMapping("/ocr-attachments")
    public PageResponse<OcrAttachmentSummaryResponse> listOcrAttachments(
            Caller caller,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ocrApiService.listOcrAttachments(caller, status, keyword, page, size);
    }
}
