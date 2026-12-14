package com.example.documentservice.service;

import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentResponse;
import com.example.documentservice.dto.TemplateGroup;
import com.example.documentservice.dto.TemplateRequest;
import com.example.documentservice.dto.TemplateResponse;
import com.example.documentservice.entity.Attachment;
import com.example.documentservice.entity.DocumentTemplate;
import com.example.documentservice.repository.DocumentTemplateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.stream.Collectors;

/** Mẫu văn bản: Admin quản lý; ai cũng tạo được bản thảo từ mẫu còn dùng. Bản thảo giữ bản sao tệp riêng. */
@Service
@RequiredArgsConstructor
public class TemplateService {
    private final DocumentTemplateRepository templates;
    private final DocumentService documents;
    private final AttachmentService files;
    private final JsonPart parts;

    public TemplateResponse create(Caller caller, String body, MultipartFile file) {
        requireAdmin(caller);
        DocumentTemplate t = new DocumentTemplate();
        t.setCreatedBy(caller.id());
        return save(caller, t, body, file);
    }

    /** Thay toàn bộ thuộc tính; không gửi tệp thì giữ tệp cũ. */
    public TemplateResponse update(Caller caller, long id, String body, MultipartFile file) {
        requireAdmin(caller);
        return save(caller, find(id), body, file);
    }

    private TemplateResponse save(Caller caller, DocumentTemplate t, String body, MultipartFile file) {
        TemplateRequest req = parts.read("template", body, TemplateRequest.class);
        documents.validate(req.toDraft()); // danh mục phải đang hoạt động, kiểm tra trước khi đẩy tệp
        t.setName(req.name().trim());
        t.setDocTypeId(req.docTypeId());
        t.setDirection(req.direction());
        t.setSummary(req.summary().trim());
        t.setUrgencyId(req.urgencyId());
        t.setConfidentialityId(req.confidentialityId());
        t.setUpdatedAt(Instant.now());
        if (file == null) {
            return TemplateResponse.from(templates.save(t));
        }
        Attachment staged = files.stage(caller, "templates/", file);
        String oldBucket = t.getBucket();
        String oldKey = t.getStorageKey();
        t.setFileName(staged.getFileName());
        t.setBucket(staged.getBucket());
        t.setStorageKey(staged.getStorageKey());
        t.setMimeType(staged.getMimeType());
        t.setFileSize(staged.getFileSize());
        DocumentTemplate saved;
        try {
            saved = templates.save(t);
        } catch (RuntimeException e) {
            files.discard(staged);
            throw e;
        }
        if (oldKey != null) files.discard(oldBucket, oldKey); // bản thảo đã tạo giữ bản sao riêng
        return TemplateResponse.from(saved);
    }

    public TemplateResponse setActive(Caller caller, long id, boolean active) {
        requireAdmin(caller);
        DocumentTemplate t = find(id);
        t.setActive(active);
        t.setUpdatedAt(Instant.now());
        return TemplateResponse.from(templates.save(t));
    }

    /** Nhóm theo loại văn bản; mẫu đã ngưng chỉ Admin xem được khi yêu cầu. */
    public List<TemplateGroup> list(Caller caller, boolean includeInactive) {
        boolean all = includeInactive && caller.isAdmin();
        return templates.findAll(Sort.by("docTypeId", "name", "id")).stream()
                .filter(t -> all || t.isActive())
                .map(TemplateResponse::from)
                .collect(Collectors.groupingBy(TemplateResponse::docTypeId, LinkedHashMap::new, Collectors.toList()))
                .entrySet().stream().map(e -> new TemplateGroup(e.getKey(), e.getValue())).toList();
    }

    public DocumentResponse createDraft(Caller caller, long id) {
        DocumentTemplate t = find(id);
        if (!t.isActive()) throw new ResponseStatusException(HttpStatus.CONFLICT, "Template is no longer in use");
        var draft = new TemplateRequest(t.getName(), t.getDocTypeId(), t.getDirection(), t.getSummary(), t.getUrgencyId(),
                t.getConfidentialityId()).toDraft();
        Attachment copy = t.getStorageKey() == null ? null : files.stageCopy(caller, t);
        try {
            return documents.create(caller, draft, copy);
        } catch (RuntimeException e) {
            if (copy != null) files.discard(copy);
            throw e;
        }
    }

    private DocumentTemplate find(long id) {
        return templates.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
    }

    private static void requireAdmin(Caller caller) {
        if (!caller.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an Admin can manage templates");
    }
}
