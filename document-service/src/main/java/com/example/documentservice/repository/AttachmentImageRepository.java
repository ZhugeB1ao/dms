package com.example.documentservice.repository;

import com.example.documentservice.entity.AttachmentImage;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface AttachmentImageRepository extends JpaRepository<AttachmentImage, Long> {
    List<AttachmentImage> findByAttachmentIdOrderByImageNo(Long attachmentId);

    Optional<AttachmentImage> findByAttachmentIdAndImageNo(Long attachmentId, int imageNo);

    List<AttachmentImage> findByAttachmentIdIn(Collection<Long> attachmentIds);
}
