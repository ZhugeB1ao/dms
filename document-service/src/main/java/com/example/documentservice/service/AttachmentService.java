package com.example.documentservice.service;

import com.example.documentservice.config.AttachmentProperties;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.AttachmentResponse;
import com.example.documentservice.dto.PresignedUrlResponse;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.AttachmentImage;
import com.example.documentservice.entity.DocumentTemplate;
import com.example.documentservice.messaging.EmbedJobPublisher;
import com.example.documentservice.repository.AttachmentImageRepository;
import com.example.documentservice.repository.AttachmentRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Slf4j
@Service
public class AttachmentService {
    private final AttachmentRepository attachments;
    private final AttachmentImageRepository images;
    private final DocumentService documentService;
    private final ObjectStorage storage;
    private final FileValidator fileValidator;
    private final AttachmentProperties properties;
    private final EmbedJobPublisher embedJobPublisher;
    private final TransactionTemplate tx;
    private final String bucket;

    public AttachmentService(
            AttachmentRepository attachments,
            AttachmentImageRepository images,
            DocumentService documentService,
            ObjectStorage storage,
            FileValidator fileValidator,
            AttachmentProperties properties,
            EmbedJobPublisher embedJobPublisher,
            TransactionTemplate tx,
            @Value("${minio.bucket}") String bucket) {
        this.attachments = attachments;
        this.images = images;
        this.documentService = documentService;
        this.storage = storage;
        this.fileValidator = fileValidator;
        this.properties = properties;
        this.embedJobPublisher = embedJobPublisher;
        this.tx = tx;
        this.bucket = bucket;
    }

    @Transactional(readOnly = true)
    public List<AttachmentResponse> list(Caller caller, long docId, boolean includeHistory) {
        if (includeHistory) documentService.requireVisible(caller, docId);
        else documentService.requireReadable(caller, docId);
        List<Attachment> rows = includeHistory
                ? attachments.findByDocumentIdOrderByIdDesc(docId)
                : attachments.findByDocumentIdAndIsCurrentTrueOrderByIdDesc(docId);
        return rows.stream().map(AttachmentResponse::from).toList();
    }

    @Transactional(readOnly = true)
    public List<AttachmentResponse> versions(Caller caller, long docId, long attachmentId) {
        documentService.requireVisible(caller, docId);
        Attachment target = attachments.findByIdAndDocumentId(attachmentId, docId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        return attachments.findByDocumentIdAndFileGroupIdOrderByVersionNoDesc(docId, target.getFileGroupId())
                .stream().map(AttachmentResponse::from).toList();
    }

    public AttachmentResponse upload(Caller caller, long docId, MultipartFile file) {
        documentService.requireAttachable(caller, docId);
        FileValidator.ValidatedFile validated = fileValidator.validate(file);
        String groupId = UUID.randomUUID().toString();
        String key = buildStorageKey(docId, groupId, 1, validated.extension());
        putToStorage(key, file, validated);
        try {
            Attachment saved = tx.execute(status -> {
                documentService.lockAttachable(caller, docId);
                return attachments.saveAndFlush(Attachment.builder()
                        .documentId(docId)
                        .fileGroupId(groupId)
                        .fileName(validated.fileName())
                        .bucket(bucket)
                        .storageKey(key)
                        .mimeType(validated.mimeType())
                        .fileSize(validated.size())
                        .versionNo(1)
                        .isCurrent(true)
                        .uploadedBy(caller.id())
                        .build());
            });
            return AttachmentResponse.from(saved);
        } catch (RuntimeException e) {
            safeDelete(bucket, key);
            throw e;
        }
    }

    /** Đưa tệp lên kho trước, trả dòng attachment chưa gắn văn bản: bên gọi lưu trong transaction của mình, lỗi thì discard. */
    Attachment stage(Caller caller, String folder, MultipartFile file) {
        FileValidator.ValidatedFile validated = fileValidator.validate(file);
        String groupId = UUID.randomUUID().toString();
        String key = folder + groupId + "/v1/" + UUID.randomUUID() + validated.extension();
        putToStorage(key, file, validated);
        return Attachment.builder().fileGroupId(groupId).fileName(validated.fileName()).bucket(bucket).storageKey(key)
                .mimeType(validated.mimeType()).fileSize(validated.size()).uploadedBy(caller.id()).build();
    }

    /** Như stage nhưng nguồn là tệp mẫu trong kho: bản thảo có bản sao riêng, sửa hay xóa không đụng tới mẫu. */
    Attachment stageCopy(Caller caller, DocumentTemplate template) {
        String groupId = UUID.randomUUID().toString();
        String source = template.getStorageKey();
        String extension = StringUtils.getFilenameExtension(source); // null khi khóa trong kho không có đuôi
        String key = "documents/from-template/" + groupId + "/v1/" + UUID.randomUUID()
                + (extension == null ? "" : "." + extension);
        try (InputStream in = storage.get(template.getBucket(), source)) {
            storage.put(bucket, key, in, template.getFileSize(), template.getMimeType());
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Object storage unavailable", e);
        }
        return Attachment.builder().fileGroupId(groupId).fileName(template.getFileName()).bucket(bucket).storageKey(key)
                .mimeType(template.getMimeType()).fileSize(template.getFileSize()).uploadedBy(caller.id()).build();
    }

    void discard(Attachment staged) {
        safeDelete(staged.getBucket(), staged.getStorageKey());
    }

    void discard(String targetBucket, String key) {
        safeDelete(targetBucket, key);
    }

    public AttachmentResponse replace(Caller caller, long docId, long attachmentId, MultipartFile file) {
        documentService.requireEditableDraft(caller, docId);
        Attachment target = attachments.findByIdAndDocumentId(attachmentId, docId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        String groupId = target.getFileGroupId();
        Attachment latest = attachments.findByDocumentIdAndFileGroupIdOrderByVersionNoDesc(docId, groupId)
                .stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        int nextVersion = latest.getVersionNo() + 1;

        FileValidator.ValidatedFile validated = fileValidator.validate(file);
        String newKey = buildStorageKey(docId, groupId, nextVersion, validated.extension());
        putToStorage(newKey, file, validated);
        try {
            List<Long> supersededIds = new ArrayList<>();
            Attachment saved = tx.execute(status -> {
                documentService.lockEditableDraft(caller, docId);
                List<Attachment> currentVersions = attachments.findByDocumentIdAndFileGroupIdOrderByVersionNoDesc(docId, groupId);
                if (currentVersions.isEmpty()) {
                    throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found");
                }
                int maxVersion = currentVersions.get(0).getVersionNo();
                if (maxVersion >= nextVersion) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "Attachment was modified concurrently");
                }
                for (Attachment existing : currentVersions) {
                    if (existing.isCurrent()) {
                        supersededIds.add(existing.getId());
                        existing.setCurrent(false);
                        attachments.saveAndFlush(existing);
                    }
                }
                return attachments.saveAndFlush(Attachment.builder()
                        .documentId(docId)
                        .fileGroupId(groupId)
                        .fileName(validated.fileName())
                        .bucket(bucket)
                        .storageKey(newKey)
                        .mimeType(validated.mimeType())
                        .fileSize(validated.size())
                        .versionNo(nextVersion)
                        .isCurrent(true)
                        .uploadedBy(caller.id())
                        .build());
            });
            for (Long oldId : supersededIds) {
                embedJobPublisher.publishDelete(oldId, docId);
            }
            return AttachmentResponse.from(saved);
        } catch (DataIntegrityViolationException e) {
            safeDelete(bucket, newKey);
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Attachment was modified concurrently", e);
        } catch (RuntimeException e) {
            safeDelete(bucket, newKey);
            throw e;
        }
    }

    public void delete(Caller caller, long docId, long attachmentId) {
        List<AttachmentImage> deletedImages = new ArrayList<>();
        List<Attachment> deletedRows = tx.execute(status -> {
            documentService.lockEditableDraft(caller, docId);
            Attachment target = attachments.findByIdAndDocumentId(attachmentId, docId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
            List<Attachment> groupRows = attachments.findByDocumentIdAndFileGroupIdOrderByVersionNoDesc(
                    docId, target.getFileGroupId());
            // Dòng attachment_images tự xóa theo (ON DELETE CASCADE), còn tệp trên MinIO phải dọn riêng
            deletedImages.addAll(images.findByAttachmentIdIn(groupRows.stream().map(Attachment::getId).toList()));
            attachments.deleteAll(groupRows);
            attachments.flush();
            return groupRows;
        });
        if (deletedRows != null) {
            for (Attachment row : deletedRows) {
                safeDelete(row.getBucket(), row.getStorageKey());
                embedJobPublisher.publishDelete(row.getId(), docId);
            }
            deletedImages.forEach(image -> safeDelete(image.getBucket(), image.getStorageKey()));
        }
    }

    @Transactional(readOnly = true)
    public PresignedUrlResponse presignUrl(Caller caller, long docId, long attachmentId, String disposition) {
        String normalized = disposition == null ? "inline" : disposition.trim().toLowerCase(Locale.ROOT);
        if (!"inline".equals(normalized) && !"attachment".equals(normalized)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "disposition must be 'inline' or 'attachment'");
        }
        documentService.requireReadable(caller, docId);
        Attachment attachment = attachments.findByIdAndDocumentId(attachmentId, docId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
        if (!attachment.isCurrent()) documentService.requireVisible(caller, docId); // bản cũ là nội bộ
        boolean inline = "inline".equals(normalized) && fileValidator.isPreviewable(attachment.getMimeType());
        String effectiveDisposition = inline ? "inline" : "attachment";
        int expirySeconds = properties.getPresignExpirySeconds();
        String url = storage.presignGet(
                attachment.getBucket(),
                attachment.getStorageKey(),
                attachment.getFileName(),
                attachment.getMimeType(),
                inline,
                expirySeconds);
        return new PresignedUrlResponse(url, Instant.now().plusSeconds(expirySeconds), expirySeconds, effectiveDisposition);
    }

    private void putToStorage(String key, MultipartFile file, FileValidator.ValidatedFile validated) {
        try (InputStream in = file.getInputStream()) {
            storage.put(bucket, key, in, validated.size(), validated.mimeType());
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unable to read uploaded file", e);
        }
    }

    private static String buildStorageKey(long docId, String groupId, int versionNo, String extension) {
        return "documents/" + docId + "/" + groupId + "/v" + versionNo + "/" + UUID.randomUUID() + extension;
    }

    private void safeDelete(String targetBucket, String key) {
        try {
            storage.delete(targetBucket, key);
        } catch (RuntimeException ex) {
            log.warn("Best-effort object cleanup failed for bucket={} key={}", targetBucket, key, ex);
        }
    }
}
