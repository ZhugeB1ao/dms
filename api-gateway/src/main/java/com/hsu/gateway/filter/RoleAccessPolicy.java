package com.hsu.gateway.filter;

import java.util.List;
import java.util.regex.Pattern;

/**
 * Phân quyền tại gateway. ADMIN dùng mọi API. Role khác (MANAGER, EMPLOYEE) bị giới hạn ở hai nhóm gateway tự khóa:
 * /api/files (file-service: không cho) và /api/ai (chỉ hỏi đáp: chat, giọng nói, lịch sử hội thoại). Các API còn lại
 * (văn bản, hồ sơ, danh mục, phòng ban, tài khoản...) do chính service phía sau kiểm role.
 * Role khác ADMIN chỉ được dùng đường dẫn gồm ký tự [A-Za-z0-9_/-] nên không lách được bằng "..", "%66iles", ";", "//".
 * Thêm endpoint hỏi đáp mới ở ai-service thì phải thêm vào AI_USER_PATHS, nếu không MANAGER và EMPLOYEE sẽ nhận 403.
 */
final class RoleAccessPolicy {

    static final String ADMIN = "ADMIN";

    private static final Pattern PLAIN_PATH = Pattern.compile("(/[A-Za-z0-9_-]+)+/?");

    private static final Pattern RESTRICTED = Pattern.compile("/api/(files|ai)(/.*)?");

    private static final List<Pattern> AI_USER_PATHS = List.of(
            Pattern.compile("/api/ai/(health|ask|ask/stream|ask/voice/stream|stt|tts|conversations)"),
            Pattern.compile("/api/ai/conversations/[A-Za-z0-9_-]+"),
            Pattern.compile("/api/ai/call/[a-z]+")
    );

    private RoleAccessPolicy() {
    }

    static boolean permits(String role, String path) {
        if (ADMIN.equals(role)) return true;
        if (path == null || !PLAIN_PATH.matcher(path).matches()) return false;
        return !RESTRICTED.matcher(path).matches() || AI_USER_PATHS.stream().anyMatch(p -> p.matcher(path).matches());
    }
}
