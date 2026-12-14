package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.TemplateGroup;
import com.example.documentservice.dto.TemplateResponse;
import com.example.documentservice.dto.TemplateStatusRequest;
import com.example.documentservice.service.TemplateService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@Tag(name = "Templates", description = "Mẫu văn bản: Admin thêm, sửa, ngưng dùng; người dùng tạo Bản thảo từ mẫu (mẫu gốc không đổi)")
@RestController
@RequestMapping("/api/documents/templates")
@RequiredArgsConstructor
public class TemplateController {
    private final TemplateService templates;

    @Operation(summary = "Danh sách mẫu nhóm theo loại văn bản; includeInactive=true (Admin) để thấy cả mẫu đã ngưng")
    @GetMapping
    public List<TemplateGroup> list(Caller caller, @RequestParam(defaultValue = "false") boolean includeInactive) {
        return templates.list(caller, includeInactive);
    }

    @Operation(summary = "Thêm mẫu (Admin). multipart: trường template (JSON) và file mẫu tùy chọn")
    @ApiResponse(responseCode = "201", description = "Mẫu mới", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Thiếu trường hoặc danh mục không hoạt động", content = @Content)
    @ApiResponse(responseCode = "403", description = "Không phải Admin", content = @Content)
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public TemplateResponse create(Caller caller, @RequestParam("template") String template,
                                   @RequestParam(value = "file", required = false) MultipartFile file) {
        return templates.create(caller, template, file);
    }

    @Operation(summary = "Sửa mẫu (Admin): thay toàn bộ thuộc tính; không gửi file thì giữ file cũ")
    @ApiResponse(responseCode = "200", description = "Mẫu sau khi sửa", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "404", description = "Không có mẫu", content = @Content)
    @PutMapping(value = "/{id}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public TemplateResponse update(Caller caller, @PathVariable long id, @RequestParam("template") String template,
                                   @RequestParam(value = "file", required = false) MultipartFile file) {
        return templates.update(caller, id, template, file);
    }

    @Operation(summary = "Ngưng dùng hoặc dùng lại mẫu (Admin)")
    @PatchMapping("/{id}/status")
    public TemplateResponse setStatus(Caller caller, @PathVariable long id, @Valid @RequestBody TemplateStatusRequest request) {
        return templates.setActive(caller, id, request.active());
    }

    @Operation(summary = "Tạo Bản thảo từ mẫu: chép thuộc tính mặc định và tệp mẫu")
    @ApiResponse(responseCode = "201", description = "Bản thảo mới của người gọi", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "404", description = "Không có mẫu", content = @Content)
    @ApiResponse(responseCode = "409", description = "Mẫu đã ngưng dùng", content = @Content)
    @PostMapping("/{id}/drafts")
    @ResponseStatus(HttpStatus.CREATED)
    public DocumentResponse createDraft(Caller caller, @PathVariable long id) {
        return templates.createDraft(caller, id);
    }
}
