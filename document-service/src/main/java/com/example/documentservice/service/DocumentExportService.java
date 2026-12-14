package com.example.documentservice.service;

import com.example.documentservice.client.CatalogClient;
import com.example.documentservice.client.DepartmentClient;
import com.example.documentservice.config.Caller;
import com.example.documentservice.dto.DocumentFilter;
import com.example.documentservice.entity.Document;
import com.example.documentservice.entity.DocumentDirection;
import com.example.documentservice.entity.DocumentStatus;
import com.example.documentservice.repository.DocumentRepository;
import com.example.documentservice.service.export.ExportFormat;
import com.example.documentservice.service.export.ExportRow;
import com.example.documentservice.service.export.PdfExporter;
import com.example.documentservice.service.export.XlsxExporter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Slf4j
@Service
public class DocumentExportService {
    private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter ROW_DATE_FMT = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final DateTimeFormatter FILE_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    private final DocumentRepository documents;
    private final CatalogClient catalog;
    private final DepartmentClient departments;
    private final int maxRows;

    public DocumentExportService(
            DocumentRepository documents,
            CatalogClient catalog,
            DepartmentClient departments,
            @Value("${export.max-rows:5000}") int maxRows) {
        this.documents = documents;
        this.catalog = catalog;
        this.departments = departments;
        this.maxRows = maxRows;
    }

    public record ExportedFile(byte[] bytes, String contentType, String fileName) {}

    public ExportedFile export(Caller caller, ExportFormat format, DocumentFilter filter) {
        Specification<Document> spec = DocumentService.searchSpec(caller, filter);
        long total = documents.count(spec);
        if (total > maxRows) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    String.format(Locale.US,
                            "Export exceeds the %,d-row limit (found %,d rows). Please narrow your filters and try again.",
                            maxRows, total));
        }

        List<Document> found = documents.findAll(spec, DocumentService.sorting(filter));
        Map<Long, String> docTypes = found.isEmpty() ? Map.of() : loadDocTypeNames();
        Map<Long, String> deptNames = found.isEmpty() ? Map.of() : loadDepartmentNames();

        List<ExportRow> rows = found.stream()
                .map(d -> toRow(d, docTypes, deptNames))
                .toList();

        ZonedDateTime now = ZonedDateTime.now(ZONE);
        byte[] bytes = switch (format) {
            case XLSX -> XlsxExporter.export(rows);
            case PDF -> PdfExporter.export(rows, now);
        };
        String fileName = "danh-sach-van-ban-" + FILE_DATE_FMT.format(now) + "." + format.extension();
        return new ExportedFile(bytes, format.contentType(), fileName);
    }

    private Map<Long, String> loadDocTypeNames() {
        try {
            Map<Long, String> map = catalog.activeNames(CatalogClient.Type.DOC_TYPE);
            return map != null ? map : Map.of();
        } catch (ResponseStatusException e) {
            log.warn("Unable to load DOC_TYPE names for export, falling back to IDs: {}", e.getReason());
            return Map.of();
        }
    }

    private Map<Long, String> loadDepartmentNames() {
        try {
            Map<Long, String> map = departments.activeNames();
            return map != null ? map : Map.of();
        } catch (ResponseStatusException e) {
            log.warn("Unable to load department names for export, falling back to IDs: {}", e.getReason());
            return Map.of();
        }
    }

    private static ExportRow toRow(Document d, Map<Long, String> docTypes, Map<Long, String> deptNames) {
        String docType = docTypes.getOrDefault(d.getDocTypeId(), "#" + d.getDocTypeId());
        String dept = deptNames.getOrDefault(d.getDepartmentId(), "#" + d.getDepartmentId());
        return new ExportRow(
                formatNumber(d),
                formatDate(d),
                d.getSummary() == null ? "" : d.getSummary(),
                docType,
                dept,
                formatStatus(d.getStatus())
        );
    }

    private static String formatNumber(Document d) {
        if (d.getDirection() == DocumentDirection.INCOMING) {
            if (hasText(d.getIncomingNumber())) return d.getIncomingNumber().trim();
            if (hasText(d.getOriginalNumber())) return d.getOriginalNumber().trim();
        }
        return hasText(d.getDocNumber()) ? d.getDocNumber().trim() : "";
    }

    private static String formatDate(Document d) {
        LocalDate date = d.getIssueDate();
        if (date == null) date = d.getReceivedDate();
        if (date == null && d.getCreatedAt() != null) {
            date = d.getCreatedAt().atZone(ZONE).toLocalDate();
        }
        return date == null ? "" : ROW_DATE_FMT.format(date);
    }

    private static String formatStatus(DocumentStatus status) {
        if (status == null) return "";
        return switch (status) {
            case DRAFT -> "Bản thảo";
            case PENDING_PUBLICATION -> "Chờ công bố";
            case PUBLISHED -> "Đã công bố";
            case NEW -> "Mới tiếp nhận";
            case ASSIGNED -> "Đã giao xử lý";
            case PROCESSING -> "Đang xử lý";
            case COMPLETED -> "Hoàn thành";
        };
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
