-- Mẫu văn bản (US17): thuộc tính mặc định của bản thảo và một tệp mẫu tùy chọn. Ngưng dùng thì active = false, không xóa.
CREATE TABLE document_templates (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name               VARCHAR(255)             NOT NULL,
    doc_type_id        BIGINT                   NOT NULL,
    direction          VARCHAR(20)              NOT NULL,
    summary            VARCHAR(2000)            NOT NULL,
    urgency_id         BIGINT                   NOT NULL,
    confidentiality_id BIGINT                   NOT NULL,
    file_name          VARCHAR(255),
    bucket             VARCHAR(100),
    storage_key        VARCHAR(500),
    mime_type          VARCHAR(100),
    file_size          BIGINT,
    active             BOOLEAN                  NOT NULL,
    created_by         BIGINT                   NOT NULL,
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL
);
