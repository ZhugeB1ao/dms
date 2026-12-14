package com.example.documentservice.repository;

import com.example.documentservice.entity.DocumentRecipient;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface DocumentRecipientRepository extends JpaRepository<DocumentRecipient, Long> {
    List<DocumentRecipient> findByDocumentIdOrderByIdAsc(long documentId);

    Optional<DocumentRecipient> findByIdAndDocumentId(long id, long documentId);

    boolean existsByDocumentIdAndDepartmentId(long documentId, long departmentId);

    boolean existsByDocumentIdAndDepartmentIdAndIdNot(long documentId, long departmentId, long id);

    boolean existsByDocumentIdAndOrganizationId(long documentId, long organizationId);

    boolean existsByDocumentIdAndOrganizationIdAndIdNot(long documentId, long organizationId, long id);
}
