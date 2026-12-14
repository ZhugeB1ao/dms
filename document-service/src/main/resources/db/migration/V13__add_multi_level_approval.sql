-- Duyệt nhiều cấp (US30). document_id NULL: cấu hình của loại văn bản; khác NULL: bản chụp cho một lần trình,
-- để Admin đổi cấu hình không làm xáo trộn văn bản đang duyệt dở. Mỗi cấp là một người hoặc Manager của một đơn vị.
CREATE TABLE approval_steps (
    id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    doc_type_id            BIGINT NOT NULL,
    document_id            BIGINT REFERENCES documents (id) ON DELETE CASCADE,
    step_order             INT    NOT NULL,
    approver_user_id       BIGINT,
    approver_department_id BIGINT,
    CONSTRAINT chk_approval_steps_approver CHECK ((approver_user_id IS NULL) <> (approver_department_id IS NULL))
);
CREATE INDEX idx_approval_steps_document ON approval_steps (document_id, step_order);
CREATE INDEX idx_approval_steps_doc_type ON approval_steps (doc_type_id);

-- approval_step NULL: không đi theo cấu hình nhiều cấp.
ALTER TABLE documents ADD COLUMN approval_step INT;
ALTER TABLE documents ADD COLUMN current_approver_department_id BIGINT;
