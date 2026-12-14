package com.example.documentservice.repository;

import com.example.documentservice.entity.DocumentLink;
import com.example.documentservice.entity.DocumentLinkType;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface DocumentLinkRepository extends JpaRepository<DocumentLink, Long> {
    List<DocumentLink> findBySourceDocumentIdOrderByIdAsc(long sourceDocumentId);

    List<DocumentLink> findByTargetDocumentIdOrderByIdAsc(long targetDocumentId);

    Optional<DocumentLink> findByIdAndSourceDocumentId(long id, long sourceDocumentId);

    boolean existsBySourceDocumentIdAndTargetDocumentIdAndLinkType(
            long sourceDocumentId, long targetDocumentId, DocumentLinkType linkType);
}
