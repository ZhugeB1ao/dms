package com.example.documentservice.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Repository
@RequiredArgsConstructor
public class NumberCounterRepository {
    private final JdbcTemplate jdbc;

    /**
     * Số kế tiếp của dãy (scope, loại văn bản, năm). Dòng counter bị khóa tới khi transaction kết thúc nên hai người không thể
     * lấy cùng một số; transaction rollback thì số được trả lại. MANDATORY: gọi ngoài transaction là lỗi, vì khóa sẽ nhả ngay.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public int next(String scope, long docTypeId, int year) {
        // Dòng phải có sẵn thì FOR UPDATE mới có cái để khóa; nhiều request đầu năm cùng chèn thì chỉ một dòng được tạo
        jdbc.update("INSERT INTO number_counters (scope, doc_type_id, seq_year, last_number) VALUES (?, ?, ?, 0) ON CONFLICT DO NOTHING",
                scope, docTypeId, year);
        int next = jdbc.queryForObject(
                "SELECT last_number FROM number_counters WHERE scope = ? AND doc_type_id = ? AND seq_year = ? FOR UPDATE",
                Integer.class, scope, docTypeId, year) + 1;
        jdbc.update("UPDATE number_counters SET last_number = ? WHERE scope = ? AND doc_type_id = ? AND seq_year = ?",
                next, scope, docTypeId, year);
        return next;
    }
}
