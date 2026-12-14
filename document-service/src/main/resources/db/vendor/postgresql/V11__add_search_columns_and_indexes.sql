-- Bản chữ OCR đã hạ thường và bỏ dấu, DB tự tính khi ocr_text đổi (bỏ dấu lúc truy vấn mất ~8s với 10.000 tệp).
-- Bảng ký tự phải trùng DocumentService.ACCENTED. Bản H2 (test) giống hệt, chỉ thiếu STORED vì H2 không nhận từ này.
ALTER TABLE attachments ADD COLUMN ocr_search TEXT GENERATED ALWAYS AS (translate(lower(ocr_text),
    'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
    'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd')) STORED;

-- Cột lọc của màn hình tìm kiếm; department_id đã đứng đầu idx_documents_department_status (V2).
CREATE INDEX idx_documents_doc_number ON documents (doc_number);
CREATE INDEX idx_documents_status ON documents (status);
CREATE INDEX idx_documents_issue_date ON documents (issue_date);

-- Full text trên trích yếu (checklist BE-6). Tìm kiếm hiện tại so chuỗi con không dấu nên chưa dùng tới index này.
CREATE INDEX idx_documents_summary_fts ON documents USING gin (to_tsvector('simple', summary));
