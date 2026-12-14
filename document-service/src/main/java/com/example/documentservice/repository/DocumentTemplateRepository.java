package com.example.documentservice.repository;

import com.example.documentservice.entity.DocumentTemplate;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocumentTemplateRepository extends JpaRepository<DocumentTemplate, Long> {
}
