package com.example.documentservice.repository;

import com.example.documentservice.entity.Assignment;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface AssignmentRepository extends JpaRepository<Assignment, Long> {
    List<Assignment> findByDocumentIdOrderByIdAsc(long documentId);

    List<Assignment> findByDocumentIdAndCurrentTrue(long documentId);
}
