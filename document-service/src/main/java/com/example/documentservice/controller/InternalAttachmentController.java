package com.example.documentservice.controller;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AttachmentOcrResponse;
import com.example.documentservice.dto.ReadableAttachmentsRequest;
import com.example.documentservice.dto.InternalEmbedContextResponse;
import com.example.documentservice.dto.InternalOcrUpdateRequest;
import com.example.documentservice.service.AttachmentImageService;
import com.example.documentservice.service.DocumentService;
import com.example.documentservice.service.OcrApiService;
import io.swagger.v3.oas.annotations.Hidden;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

@Hidden
@RestController
@RequestMapping("/internal/attachments")
@RequiredArgsConstructor
public class InternalAttachmentController {
    private final OcrApiService ocrApiService;
    private final AttachmentImageService images;
    private final DocumentService documents;

    @PostMapping("/readable")
    public List<Long> readable(@Valid @RequestBody ReadableAttachmentsRequest req) {
        return documents.readableAttachmentIds(
                new Caller(req.userId(), req.role(), req.departmentId()), req.attachmentIds());
    }

    @PutMapping(value = "/{attachmentId}/images/{imageNo}", consumes = MediaType.IMAGE_PNG_VALUE)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void saveImage(
            @PathVariable long attachmentId,
            @PathVariable int imageNo,
            @RequestParam int page,
            @RequestBody byte[] png) {
        images.store(attachmentId, imageNo, page, png);
    }

    @GetMapping("/{attachmentId}/content")
    public ResponseEntity<StreamingResponseBody> streamContent(@PathVariable long attachmentId) {
        OcrApiService.InternalContent content = ocrApiService.loadInternalContent(attachmentId);
        MediaType mediaType = MediaType.parseMediaType(content.mimeType());
        ContentDisposition disposition = ContentDisposition.attachment()
                .filename(content.fileName(), StandardCharsets.UTF_8)
                .build();
        StreamingResponseBody body = out -> {
            try (InputStream in = content.stream()) {
                in.transferTo(out);
            }
        };
        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
                .contentType(mediaType)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString());
        if (content.fileSize() >= 0) {
            builder.contentLength(content.fileSize());
        }
        return builder.body(body);
    }

    @PutMapping("/{attachmentId}/ocr")
    public AttachmentOcrResponse updateOcr(
            @PathVariable long attachmentId,
            @Valid @RequestBody InternalOcrUpdateRequest req) {
        return ocrApiService.handleInternalOcrUpdate(attachmentId, req);
    }

    @GetMapping("/{attachmentId}/embed-context")
    public InternalEmbedContextResponse embedContext(@PathVariable long attachmentId) {
        return ocrApiService.getInternalEmbedContext(attachmentId);
    }
}
