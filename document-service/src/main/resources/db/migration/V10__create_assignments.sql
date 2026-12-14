-- Lịch sử giao xử lý công văn đến. Người đang được giao là bản ghi is_current (và documents.assignee_id, dùng cho quyền xem).
-- role: hiện chỉ có PRIMARY (người xử lý chính).
CREATE TABLE assignments (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id BIGINT                   NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    assignee_id BIGINT                   NOT NULL,
    role        VARCHAR(20)              NOT NULL,
    instruction VARCHAR(1000)            NOT NULL,
    deadline    TIMESTAMP WITH TIME ZONE NOT NULL,
    assigned_by BIGINT                   NOT NULL,
    is_current  BOOLEAN                  NOT NULL,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_assignments_document ON assignments (document_id);
