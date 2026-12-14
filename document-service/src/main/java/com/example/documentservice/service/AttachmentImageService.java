package com.example.documentservice.service;

import com.example.documentservice.config.AttachmentProperties;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AttachmentImageResponse;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.AttachmentImage;
import com.example.documentservice.entity.OcrStatus;
import com.example.documentservice.repository.AttachmentImageRepository;
import com.example.documentservice.repository.AttachmentRepository;
import com.example.documentservice.repository.DocumentRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.util.Arrays;
import java.util.List;

/** Hình do ocr-worker tách ra: nhận qua /internal, người dùng xem và tải bằng presigned URL như tệp đính kèm. */
@Service
@RequiredArgsConstructor
public class AttachmentImageService {
    private static final int MAX_IMAGES = 50;
    private static final int MAX_BYTES = 10 * 1024 * 1024;
    private static final byte[] PNG_HEADER = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    private static final String PNG = "image/png";

    private final AttachmentImageRepository images;
    private final AttachmentRepository attachments;
    private final DocumentRepository documents;
    private final DocumentService documentService;
    private final ObjectStorage storage;
    private final AttachmentProperties properties;

    /** Ghi đè nếu đã có hình cùng số (job OCR được giao lại). */
    public void store(long attachmentId, int imageNo, int pageNo, byte[] png) {
        if (imageNo < 1 || imageNo > MAX_IMAGES || pageNo < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid image or page number");
        }
        if (png.length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "Image is too large");
        }
        if (png.length < PNG_HEADER.length || !Arrays.equals(png, 0, PNG_HEADER.length, PNG_HEADER, 0, PNG_HEADER.length)) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Image must be a PNG");
        }
        Attachment att = attachments.findById(attachmentId)
                .filter(a -> documents.findById(a.getDocumentId()).filter(d -> d.getDeletedAt() == null).isPresent())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        if (!att.isCurrent() || att.getOcrStatus() != OcrStatus.PENDING) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OCR job is not pending");
        }

        String key = "documents/" + att.getDocumentId() + "/" + att.getFileGroupId() + "/v" + att.getVersionNo()
                + "/images/" + imageNo + ".png";
        storage.put(att.getBucket(), key, new ByteArrayInputStream(png), png.length, PNG);
        AttachmentImage row = images.findByAttachmentIdAndImageNo(attachmentId, imageNo)
                .orElseGet(() -> AttachmentImage.builder().attachmentId(attachmentId).imageNo(imageNo).build());
        row.setPageNo(pageNo);
        row.setBucket(att.getBucket());
        row.setStorageKey(key);
        row.setFileSize(png.length);
        try {
            images.saveAndFlush(row);
        } catch (DataIntegrityViolationException e) {
            if (!attachments.existsById(attachmentId)) storage.delete(att.getBucket(), key); // vừa bị xóa
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Attachment changed while saving the image", e);
        }
    }

    @Transactional(readOnly = true)
    public List<AttachmentImageResponse> list(Caller caller, long documentId, long attachmentId) {
        documentService.requireReadable(caller, documentId);
        Attachment att = attachments.findByIdAndDocumentId(attachmentId, documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        if (!att.isCurrent()) documentService.requireVisible(caller, documentId);
        int expiry = properties.getPresignExpirySeconds();
        String baseName = att.getFileName().replaceFirst("\\.[^.]*$", "");
        return images.findByAttachmentIdOrderByImageNo(attachmentId).stream().map(image -> {
            String name = baseName + "-" + image.getImageNo() + ".png";
            return new AttachmentImageResponse(image.getImageNo(), image.getPageNo(), image.getFileSize(),
                    storage.presignGet(image.getBucket(), image.getStorageKey(), name, PNG, true, expiry),
                    storage.presignGet(image.getBucket(), image.getStorageKey(), name, PNG, false, expiry));
        }).toList();
    }
}
