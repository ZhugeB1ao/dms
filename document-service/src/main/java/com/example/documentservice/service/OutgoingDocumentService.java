package com.example.documentservice.service;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.client.OrganizationClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.config.FieldConflictException;
import com.example.documentservice.config.FieldValidationException;
import com.example.documentservice.dto.DocumentLinkRequest;
import com.example.documentservice.dto.DocumentLinksResponse;
import com.example.documentservice.dto.DocumentRecipientResponse;
import com.example.documentservice.dto.DocumentReplyLinkResponse;
import com.example.documentservice.dto.RecipientRequest;
import com.example.documentservice.entity.DispatchStatus;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentLink;
import com.example.documentservice.entity.DocumentLinkType;
import com.example.documentservice.entity.DocumentRecipient;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.repository.DocumentLinkRepository;
import com.example.documentservice.repository.DocumentRecipientRepository;
import com.example.documentservice.repository.DocumentRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class OutgoingDocumentService {
    private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final EnumSet<DocumentStatus> ACTIVE_OUTGOING_STATUSES = EnumSet.of(
            DocumentStatus.DRAFT,
            DocumentStatus.PENDING_PUBLICATION,
            DocumentStatus.PUBLISHED);

    private final DocumentService documents;
    private final DocumentRepository documentRepository;
    private final DocumentRecipientRepository recipients;
    private final DocumentLinkRepository links;
    private final CatalogClient catalog;
    private final DepartmentClient departments;
    private final OrganizationClient organizations;
    private final TransactionTemplate tx;

    private record ResolvedRecipient(
            Long departmentId,
            String departmentName,
            Long organizationId,
            String organizationName,
            long sendMethodId,
            String sendMethodName
    ) {
    }

    @Transactional(readOnly = true)
    public List<DocumentRecipientResponse> listRecipients(Caller caller, long docId) {
        Document doc = documents.requireReadable(caller, docId);
        requireOutgoingRead(doc);
        return recipients.findByDocumentIdOrderByIdAsc(docId).stream()
                .map(DocumentRecipientResponse::from)
                .toList();
    }

    public DocumentRecipientResponse addRecipient(Caller caller, long docId, RecipientRequest req) {
        Document pre = documents.requireVisible(caller, docId);
        requireOutgoingWrite(caller, pre);
        ResolvedRecipient resolved = resolveRecipient(req, null);
        return tx.execute(status -> {
            Document doc = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, doc);
            checkDuplicateRecipient(docId, null, resolved);
            DocumentRecipient entity = DocumentRecipient.builder()
                    .documentId(docId)
                    .departmentId(resolved.departmentId())
                    .departmentName(resolved.departmentName())
                    .organizationId(resolved.organizationId())
                    .organizationName(resolved.organizationName())
                    .sendMethodId(resolved.sendMethodId())
                    .sendMethodName(resolved.sendMethodName())
                    .build();
            return DocumentRecipientResponse.from(saveRecipient(entity, resolved));
        });
    }

    public DocumentRecipientResponse updateRecipient(Caller caller, long docId, long recipientId, RecipientRequest req) {
        Document pre = documents.requireVisible(caller, docId);
        requireOutgoingWrite(caller, pre);
        DocumentRecipient preExisting = recipients.findByIdAndDocumentId(recipientId, docId)
                .orElseThrow(() -> notFound("Recipient not found."));
        if (preExisting.getDispatchStatus() == DispatchStatus.SENT) {
            throw conflict("Sent recipients cannot be modified or deleted.");
        }
        ResolvedRecipient resolved = resolveRecipient(req, preExisting);
        return tx.execute(status -> {
            Document doc = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, doc);
            DocumentRecipient existing = recipients.findByIdAndDocumentId(recipientId, docId)
                    .orElseThrow(() -> notFound("Recipient not found."));
            if (existing.getDispatchStatus() == DispatchStatus.SENT) {
                throw conflict("Sent recipients cannot be modified or deleted.");
            }
            checkDuplicateRecipient(docId, recipientId, resolved);
            existing.setDepartmentId(resolved.departmentId());
            existing.setDepartmentName(resolved.departmentName());
            existing.setOrganizationId(resolved.organizationId());
            existing.setOrganizationName(resolved.organizationName());
            existing.setSendMethodId(resolved.sendMethodId());
            existing.setSendMethodName(resolved.sendMethodName());
            return DocumentRecipientResponse.from(saveRecipient(existing, resolved));
        });
    }

    public void removeRecipient(Caller caller, long docId, long recipientId) {
        tx.executeWithoutResult(status -> {
            Document doc = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, doc);
            DocumentRecipient existing = recipients.findByIdAndDocumentId(recipientId, docId)
                    .orElseThrow(() -> notFound("Recipient not found."));
            if (existing.getDispatchStatus() == DispatchStatus.SENT) {
                throw conflict("Sent recipients cannot be modified or deleted.");
            }
            recipients.delete(existing);
        });
    }

    public DocumentRecipientResponse markRecipientSent(Caller caller, long docId, long recipientId, LocalDate sentDate) {
        DocumentRecipientResponse sent = tx.execute(status -> {
            Document doc = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, doc);
            if (doc.getStatus() != DocumentStatus.PUBLISHED) {
                throw conflict("Only published outgoing documents can be marked as sent.");
            }
            DocumentRecipient existing = recipients.findByIdAndDocumentId(recipientId, docId)
                    .orElseThrow(() -> notFound("Recipient not found."));
            if (existing.getDispatchStatus() == DispatchStatus.SENT) {
                throw conflict("Recipient has already been marked as sent.");
            }
            existing.setDispatchStatus(DispatchStatus.SENT);
            existing.setSentDate(sentDate != null ? sentDate : LocalDate.now(ZONE));
            return DocumentRecipientResponse.from(recipients.saveAndFlush(existing));
        });
        documents.republishEmbeddings(docId); // đơn vị nhận giờ đọc được, chỉ mục AI phải biết
        return sent;
    }

    @Transactional(readOnly = true)
    public DocumentLinksResponse listLinks(Caller caller, long docId) {
        documents.requireReadable(caller, docId);
        List<DocumentLink> outgoing = links.findBySourceDocumentIdOrderByIdAsc(docId);
        List<DocumentLink> incoming = links.findByTargetDocumentIdOrderByIdAsc(docId);

        Set<Long> relatedIds = new HashSet<>();
        outgoing.forEach(link -> relatedIds.add(link.getTargetDocumentId()));
        incoming.forEach(link -> relatedIds.add(link.getSourceDocumentId()));

        Map<Long, Document> visibleDocs = relatedIds.isEmpty()
                ? Map.of()
                : documentRepository.findAll(
                        DocumentService.visibleToSpec(caller)
                                .and((root, query, cb) -> root.get("id").in(relatedIds)))
                        .stream()
                        .collect(Collectors.toMap(Document::getId, Function.identity()));

        List<DocumentReplyLinkResponse> repliedTo = outgoing.stream()
                .filter(link -> visibleDocs.containsKey(link.getTargetDocumentId()))
                .map(link -> DocumentReplyLinkResponse.from(link, visibleDocs.get(link.getTargetDocumentId())))
                .toList();
        List<DocumentReplyLinkResponse> repliedBy = incoming.stream()
                .filter(link -> visibleDocs.containsKey(link.getSourceDocumentId()))
                .map(link -> DocumentReplyLinkResponse.from(link, visibleDocs.get(link.getSourceDocumentId())))
                .toList();
        return new DocumentLinksResponse(repliedTo, repliedBy);
    }

    public DocumentReplyLinkResponse addReplyLink(Caller caller, long docId, DocumentLinkRequest req) {
        return tx.execute(status -> {
            Document source = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, source);

            String linkType = req == null || req.linkType() == null ? null : req.linkType().trim();
            if (!"REPLY".equals(linkType)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only REPLY links are supported.");
            }
            Long targetId = req.targetDocumentId();
            if (targetId == null || targetId <= 0) {
                throw new FieldValidationException(
                        "Select an incoming document.",
                        Map.of("targetDocumentId", "Select an incoming document."));
            }
            if (targetId == docId) {
                throw new FieldValidationException(
                        "A document cannot reply to itself.",
                        Map.of("targetDocumentId", "A document cannot reply to itself."));
            }

            Document target = documentRepository.findById(targetId)
                    .filter(d -> d.getDeletedAt() == null)
                    .orElseThrow(() -> notFound("Target document not found."));

            boolean targetVisible = documentRepository.findOne(
                    DocumentService.visibleToSpec(caller).and((root, query, cb) -> cb.equal(root.get("id"), targetId)))
                    .isPresent();
            if (!targetVisible) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                        "You do not have permission to link this document.");
            }
            if (target.getDirection() != DocumentDirection.INCOMING) {
                throw new FieldValidationException(
                        "Outgoing documents can only reply to incoming documents.",
                        Map.of("targetDocumentId", "Outgoing documents can only reply to incoming documents."));
            }
            if (links.existsBySourceDocumentIdAndTargetDocumentIdAndLinkType(docId, targetId, DocumentLinkType.REPLY)) {
                throw new FieldConflictException(
                        "This incoming document is already linked.",
                        Map.of("targetDocumentId", "This incoming document is already linked."));
            }
            try {
                DocumentLink saved = links.saveAndFlush(DocumentLink.builder()
                        .sourceDocumentId(docId)
                        .targetDocumentId(targetId)
                        .linkType(DocumentLinkType.REPLY)
                        .build());
                return DocumentReplyLinkResponse.from(saved, target);
            } catch (DataIntegrityViolationException e) {
                throw new FieldConflictException(
                        "This incoming document is already linked.",
                        Map.of("targetDocumentId", "This incoming document is already linked."));
            }
        });
    }

    public void removeReplyLink(Caller caller, long docId, long linkId) {
        tx.executeWithoutResult(status -> {
            Document source = documents.lockVisible(caller, docId);
            requireOutgoingWrite(caller, source);
            DocumentLink existing = links.findByIdAndSourceDocumentId(linkId, docId)
                    .orElseThrow(() -> notFound("Reply link not found."));
            links.delete(existing);
        });
    }

    private ResolvedRecipient resolveRecipient(RecipientRequest req, DocumentRecipient existing) {
        Long deptId = req == null ? null : req.departmentId();
        Long orgId = req == null ? null : req.organizationId();
        Long sendMethodId = req == null ? null : req.sendMethodId();

        boolean hasDept = deptId != null;
        boolean hasOrg = orgId != null;
        if (hasDept == hasOrg) {
            String msg = "Choose either an internal department or an external organization.";
            throw new FieldValidationException(msg, Map.of("departmentId", msg, "organizationId", msg));
        }

        Map<String, String> fieldErrors = new LinkedHashMap<>();
        String deptName = null;
        if (hasDept) {
            if (deptId <= 0) {
                fieldErrors.put("departmentId", "Select an active department.");
            } else if (existing != null && Objects.equals(existing.getDepartmentId(), deptId)) {
                deptName = existing.getDepartmentName();
            } else {
                var found = departments.activeName(deptId);
                if (found.isEmpty()) {
                    fieldErrors.put("departmentId", "Select an active department.");
                } else {
                    deptName = found.get();
                }
            }
        }

        String orgName = null;
        if (hasOrg) {
            if (orgId <= 0) {
                fieldErrors.put("organizationId", "Select an active external organization.");
            } else if (existing != null && Objects.equals(existing.getOrganizationId(), orgId)) {
                orgName = existing.getOrganizationName();
            } else {
                var found = organizations.activeName(orgId);
                if (found.isEmpty()) {
                    fieldErrors.put("organizationId", "Select an active external organization.");
                } else {
                    orgName = found.get();
                }
            }
        }

        String sendMethodName = null;
        if (sendMethodId == null || sendMethodId <= 0) {
            fieldErrors.put("sendMethodId", "Select an active delivery method.");
        } else if (existing != null && existing.getSendMethodId() == sendMethodId) {
            sendMethodName = existing.getSendMethodName();
        } else {
            var found = catalog.activeName(CatalogClient.Type.SEND_METHOD, sendMethodId);
            if (found.isEmpty()) {
                fieldErrors.put("sendMethodId", "Select an active delivery method.");
            } else {
                sendMethodName = found.get();
            }
        }

        if (!fieldErrors.isEmpty()) {
            throw new FieldValidationException("Check the recipient details.", fieldErrors);
        }
        return new ResolvedRecipient(deptId, deptName, orgId, orgName, sendMethodId, sendMethodName);
    }

    private void checkDuplicateRecipient(long docId, Long excludeId, ResolvedRecipient resolved) {
        if (resolved.departmentId() != null) {
            boolean exists = excludeId == null
                    ? recipients.existsByDocumentIdAndDepartmentId(docId, resolved.departmentId())
                    : recipients.existsByDocumentIdAndDepartmentIdAndIdNot(docId, resolved.departmentId(), excludeId);
            if (exists) {
                throw duplicateDepartment();
            }
        }
        if (resolved.organizationId() != null) {
            boolean exists = excludeId == null
                    ? recipients.existsByDocumentIdAndOrganizationId(docId, resolved.organizationId())
                    : recipients.existsByDocumentIdAndOrganizationIdAndIdNot(docId, resolved.organizationId(), excludeId);
            if (exists) {
                throw duplicateOrganization();
            }
        }
    }

    private DocumentRecipient saveRecipient(DocumentRecipient entity, ResolvedRecipient resolved) {
        try {
            return recipients.saveAndFlush(entity);
        } catch (DataIntegrityViolationException e) {
            throw resolved.departmentId() != null ? duplicateDepartment() : duplicateOrganization();
        }
    }

    private static void requireOutgoingRead(Document doc) {
        if (doc.getDirection() != DocumentDirection.OUTGOING) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Recipients are only available for outgoing documents.");
        }
    }

    private static void requireOutgoingWrite(Caller caller, Document doc) {
        requireOutgoingRead(doc);
        boolean hasScope = caller.isAdmin()
                || ("MANAGER".equals(caller.role()) && Objects.equals(doc.getDepartmentId(), caller.departmentId()))
                || Objects.equals(doc.getOwnerId(), caller.id());
        if (!hasScope) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "You do not have permission to update this outgoing document.");
        }
        if (!ACTIVE_OUTGOING_STATUSES.contains(doc.getStatus())) {
            throw conflict("Changes are not allowed for documents in this status.");
        }
    }

    private static FieldConflictException duplicateDepartment() {
        String msg = "This department is already listed as a recipient.";
        return new FieldConflictException(msg, Map.of("departmentId", msg));
    }

    private static FieldConflictException duplicateOrganization() {
        String msg = "This organization is already listed as a recipient.";
        return new FieldConflictException(msg, Map.of("organizationId", msg));
    }

    private static ResponseStatusException notFound(String message) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, message);
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
