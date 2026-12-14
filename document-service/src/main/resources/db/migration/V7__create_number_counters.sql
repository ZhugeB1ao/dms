-- Bộ đếm cấp số: mỗi (scope, doc_type_id, year) một dãy riêng, chỉ tăng, thu hồi văn bản cũng không giảm (BR07).
-- scope tách các dãy số độc lập: 'ISSUE' là số hiệu cấp khi công bố, dãy khác (vd. số đến) dùng scope khác.
CREATE TABLE number_counters (
    scope       VARCHAR(30) NOT NULL,
    doc_type_id BIGINT      NOT NULL,
    seq_year    INT         NOT NULL, -- không đặt là year: từ khóa trên H2
    last_number INT         NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, doc_type_id, seq_year)
);

-- Lưới an toàn: cùng loại văn bản không thể có hai văn bản trùng số (số đã gồm năm). NULL (chưa cấp số) không tính là trùng.
ALTER TABLE documents ADD CONSTRAINT uq_documents_type_number UNIQUE (doc_type_id, doc_number);
