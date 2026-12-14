-- Quy trình duyệt: thêm cấp duyệt, lý do/ý kiến và số hiệu tại thời điểm ghi (khi thu hồi là số cũ vừa bị gỡ).
ALTER TABLE document_history ADD COLUMN step_order INT;                    -- cấp duyệt (v1.0 một cấp = 1), NULL ngoài quy trình duyệt
ALTER TABLE document_history ADD COLUMN comment VARCHAR(1000);
ALTER TABLE document_history ADD COLUMN doc_number_snapshot VARCHAR(100);

ALTER TABLE document_history DROP CONSTRAINT chk_document_history_action;
ALTER TABLE document_history ADD CONSTRAINT chk_document_history_action
    CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'SUBMIT', 'APPROVE', 'REJECT', 'PUBLISH', 'REVOKE'));
