package com.example.documentservice.repository;

import com.example.documentservice.entity.ApprovalStep;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface ApprovalStepRepository extends JpaRepository<ApprovalStep, Long> {
    List<ApprovalStep> findByDocTypeIdAndDocumentIdIsNullOrderByStepOrder(long docTypeId);

    List<ApprovalStep> findByDocumentIdOrderByStepOrder(long documentId);

    Optional<ApprovalStep> findByDocumentIdAndStepOrder(long documentId, int stepOrder);

    void deleteByDocTypeIdAndDocumentIdIsNull(long docTypeId);

    void deleteByDocumentId(long documentId);
}
