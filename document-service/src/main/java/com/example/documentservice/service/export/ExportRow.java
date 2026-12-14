package com.example.documentservice.service.export;

import java.util.List;

public record ExportRow(
        String number,
        String date,
        String summary,
        String docType,
        String department,
        String status
) {
    public static final List<String> HEADERS = List.of(
            "Số hiệu / Số đến",
            "Ngày",
            "Trích yếu",
            "Loại văn bản",
            "Phòng ban",
            "Trạng thái"
    );

    public List<String> cells() {
        return List.of(number, date, summary, docType, department, status);
    }
}
