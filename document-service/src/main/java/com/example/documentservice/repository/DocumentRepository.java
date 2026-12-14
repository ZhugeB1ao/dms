package com.example.documentservice.repository;

import com.example.documentservice.entity.Document;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface DocumentRepository extends JpaRepository<Document, Long>, JpaSpecificationExecutor<Document> {
    /** Khóa dòng tới khi transaction kết thúc: các thao tác ghi trên cùng một văn bản chạy lần lượt, không ghi đè nhau. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from Document d where d.id = :id")
    Optional<Document> lockById(@Param("id") long id);

    long countByDossierIdAndDeletedAtIsNull(Long dossierId);

    @Query("select d.dossierId, count(d) from Document d where d.deletedAt is null and d.dossierId in :ids group by d.dossierId")
    List<Object[]> countActiveByDossierIds(@Param("ids") Collection<Long> ids);
}
