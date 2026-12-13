ALTER TABLE attachments ADD COLUMN ocr_status VARCHAR(20);
ALTER TABLE attachments ADD COLUMN ocr_text TEXT;
ALTER TABLE attachments ADD COLUMN ocr_error VARCHAR(1000);
ALTER TABLE attachments ADD COLUMN ocr_updated_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE attachments ADD COLUMN ocr_queued_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE attachments
    ADD CONSTRAINT chk_attachments_ocr_status
    CHECK (ocr_status IS NULL OR ocr_status IN ('PENDING', 'DONE', 'FAILED'));

CREATE INDEX idx_attachments_ocr_status ON attachments (ocr_status);
CREATE INDEX idx_attachments_doc_current_ocr ON attachments (document_id, is_current, ocr_status);
