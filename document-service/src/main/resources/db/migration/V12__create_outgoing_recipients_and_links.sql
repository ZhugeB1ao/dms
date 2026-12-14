-- Người nhận công văn đi (nội bộ: department_id, ngoài hệ thống: organization_id) và liên kết công văn đi trả lời công văn đến.
CREATE TABLE document_recipients (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id       BIGINT                   NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    department_id     BIGINT,
    department_name   VARCHAR(255),
    organization_id   BIGINT,
    organization_name VARCHAR(255),
    send_method_id    BIGINT                   NOT NULL,
    send_method_name  VARCHAR(255)             NOT NULL,
    dispatch_status   VARCHAR(20)              NOT NULL DEFAULT 'PENDING',
    sent_date         DATE,
    created_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_recipients_target_xor CHECK (
        (department_id IS NOT NULL AND organization_id IS NULL)
        OR (department_id IS NULL AND organization_id IS NOT NULL)
    ),
    CONSTRAINT chk_recipients_dispatch_status CHECK (dispatch_status IN ('PENDING', 'SENT')),
    CONSTRAINT uq_recipients_doc_dept UNIQUE (document_id, department_id),
    CONSTRAINT uq_recipients_doc_org UNIQUE (document_id, organization_id)
);
CREATE INDEX idx_document_recipients_document ON document_recipients (document_id);

CREATE TABLE document_links (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_document_id BIGINT                   NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    target_document_id BIGINT                   NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    link_type          VARCHAR(20)              NOT NULL DEFAULT 'REPLY',
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_document_links_type CHECK (link_type IN ('REPLY')),
    CONSTRAINT chk_document_links_no_self CHECK (source_document_id <> target_document_id),
    CONSTRAINT uq_document_links UNIQUE (source_document_id, target_document_id, link_type)
);
CREATE INDEX idx_document_links_source ON document_links (source_document_id);
CREATE INDEX idx_document_links_target ON document_links (target_document_id);
