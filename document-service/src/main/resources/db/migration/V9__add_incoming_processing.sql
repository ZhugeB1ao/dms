-- Công văn đến đã đăng ký (register_number khác NULL): số đến, hạn xử lý, người được giao và kết quả.
ALTER TABLE documents ADD COLUMN original_number VARCHAR(100);      -- số ký hiệu của cơ quan gửi
ALTER TABLE documents ADD COLUMN register_year INT;
ALTER TABLE documents ADD COLUMN register_number INT;               -- số đến, cấp lại từ 1 mỗi năm (BR10)
ALTER TABLE documents ADD COLUMN sender_organization_id BIGINT;
ALTER TABLE documents ADD COLUMN due_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE documents ADD COLUMN assignee_id BIGINT;
ALTER TABLE documents ADD COLUMN assigned_by BIGINT;
ALTER TABLE documents ADD COLUMN instructions VARCHAR(1000);
ALTER TABLE documents ADD COLUMN processing_result VARCHAR(1000);

-- Lưới an toàn cho bộ đếm: trong một năm không thể có hai số đến trùng nhau. NULL không tính là trùng.
ALTER TABLE documents ADD CONSTRAINT uq_documents_register UNIQUE (register_year, register_number);
CREATE INDEX idx_documents_assignee ON documents (assignee_id);

ALTER TABLE documents DROP CONSTRAINT chk_documents_status;
ALTER TABLE documents ADD CONSTRAINT chk_documents_status
    CHECK (status IN ('DRAFT', 'PENDING_PUBLICATION', 'PUBLISHED', 'NEW', 'ASSIGNED', 'PROCESSING', 'COMPLETED'));
ALTER TABLE document_history DROP CONSTRAINT chk_document_history_action;
ALTER TABLE document_history ADD CONSTRAINT chk_document_history_action
    CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'SUBMIT', 'APPROVE', 'REJECT', 'PUBLISH', 'REVOKE',
                      'REGISTER', 'ASSIGN', 'ACCEPT', 'COMPLETE'));
