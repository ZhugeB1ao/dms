package com.example.documentservice.service.ocr;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Chuyển bảng HTML (từ đầu ra VLM OCR) sang bảng Markdown giữ cấu trúc cột/hàng. */
public final class MarkdownTableConverter {
    private static final Pattern TABLE_PATTERN =
            Pattern.compile("<table\\b[^>]*>.*?</table>", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern ROW_PATTERN =
            Pattern.compile("<tr\\b[^>]*>(.*?)</tr>", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern CELL_PATTERN =
            Pattern.compile("<(td|th)\\b([^>]*)>(.*?)</\\1>", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern ROWSPAN_PATTERN =
            Pattern.compile("\\browspan\\s*=\\s*[\"']?(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern COLSPAN_PATTERN =
            Pattern.compile("\\bcolspan\\s*=\\s*[\"']?(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern BR_PATTERN =
            Pattern.compile("<br\\s*/?>", Pattern.CASE_INSENSITIVE);
    private static final Pattern TAG_PATTERN =
            Pattern.compile("<[^>]+>");
    private static final Pattern WRAPPER_TAGS =
            Pattern.compile("</?div\\b[^>]*>|<img\\b[^>]*>", Pattern.CASE_INSENSITIVE);

    private record Cell(String text, int rowspan, int colspan) {}

    private MarkdownTableConverter() {}

    public static String htmlToMarkdown(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        Matcher matcher = TABLE_PATTERN.matcher(input);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            String md = renderTable(matcher.group(0));
            String replacement = md.isEmpty() ? "" : "\n" + md + "\n";
            matcher.appendReplacement(out, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(out);
        return WRAPPER_TAGS.matcher(out.toString()).replaceAll("").trim();
    }

    static String renderTable(String tableHtml) {
        List<List<Cell>> parsedRows = new ArrayList<>();
        Matcher rowMatcher = ROW_PATTERN.matcher(tableHtml);
        while (rowMatcher.find()) {
            List<Cell> cells = new ArrayList<>();
            Matcher cellMatcher = CELL_PATTERN.matcher(rowMatcher.group(1));
            while (cellMatcher.find()) {
                String attrs = cellMatcher.group(2);
                String text = cleanCellText(cellMatcher.group(3));
                cells.add(new Cell(text, parseSpan(ROWSPAN_PATTERN, attrs), parseSpan(COLSPAN_PATTERN, attrs)));
            }
            if (!cells.isEmpty()) {
                parsedRows.add(cells);
            }
        }
        if (parsedRows.isEmpty()) {
            return "";
        }

        Map<Long, String> grid = new HashMap<>();
        int maxRow = 0;
        int maxCol = 0;
        for (int r = 0; r < parsedRows.size(); r++) {
            int c = 0;
            for (Cell cell : parsedRows.get(r)) {
                while (grid.containsKey(key(r, c))) {
                    c++;
                }
                for (int dr = 0; dr < cell.rowspan(); dr++) {
                    for (int dc = 0; dc < cell.colspan(); dc++) {
                        int rr = r + dr;
                        int cc = c + dc;
                        grid.put(key(rr, cc), (dr == 0 && dc == 0) ? cell.text() : "");
                        maxRow = Math.max(maxRow, rr);
                        maxCol = Math.max(maxCol, cc);
                    }
                }
                c += cell.colspan();
            }
        }

        List<List<String>> rows = new ArrayList<>();
        for (int r = 0; r <= maxRow; r++) {
            List<String> row = new ArrayList<>(maxCol + 1);
            boolean nonEmpty = false;
            for (int c = 0; c <= maxCol; c++) {
                String val = grid.getOrDefault(key(r, c), "");
                if (!val.isEmpty()) {
                    nonEmpty = true;
                }
                row.add(val);
            }
            if (nonEmpty) {
                rows.add(row);
            }
        }
        if (rows.isEmpty()) {
            return "";
        }

        int cols = maxCol + 1;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < rows.size(); i++) {
            List<String> row = rows.get(i);
            sb.append('|');
            for (int c = 0; c < cols; c++) {
                String val = c < row.size() ? row.get(c) : "";
                sb.append(' ').append(val).append(" |");
            }
            if (i < rows.size() - 1 || i == 0) {
                sb.append('\n');
            }
            if (i == 0) {
                sb.append('|');
                for (int c = 0; c < cols; c++) {
                    sb.append(" --- |");
                }
                if (rows.size() > 1) {
                    sb.append('\n');
                }
            }
        }
        return sb.toString();
    }

    private static long key(int r, int c) {
        return (((long) r) << 32) | (c & 0xffffffffL);
    }

    private static int parseSpan(Pattern pattern, String attrs) {
        Matcher m = pattern.matcher(attrs);
        if (!m.find()) {
            return 1;
        }
        try {
            return Math.max(1, Math.min(100, Integer.parseInt(m.group(1))));
        } catch (NumberFormatException e) {
            return 1;
        }
    }

    private static String cleanCellText(String raw) {
        String noBreaks = BR_PATTERN.matcher(raw).replaceAll(" ");
        String noTags = TAG_PATTERN.matcher(noBreaks).replaceAll(" ");
        String unescaped = noTags
                .replace("&nbsp;", " ")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace('|', '/');
        return unescaped.trim().replaceAll("\\s+", " ");
    }
}
