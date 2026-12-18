package com.hsu.gateway.filter;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RoleAccessPolicyTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "/api/files", "/api/files/upload", "/api/files/7/ocr", "/api/files/download/7",
            "/api/documents", "/api/ai/embed", "/api/ai/embed/7", "/api/ai/ask/stream",
            "/api/accounts", "/api/accounts/7", "/api/accounts/7/reset-password", "/api/accounts/me"})
    void adminCanUseEverything(String path) {
        assertTrue(RoleAccessPolicy.permits("ADMIN", path));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "/api/ai/health", "/api/ai/ask", "/api/ai/ask/stream", "/api/ai/stt", "/api/ai/tts",
            // service phía sau tự kiểm role
            "/api/documents", "/api/documents/7/attachments/3/url", "/api/dossiers/42/documents",
            "/api/categories", "/api/departments/tree", "/api/organizations/7",
            "/api/accounts/me", "/api/accounts/me/change-password"})
    void otherRolesCanAskTheAssistantAndUseTheDocumentApis(String path) {
        for (String role : new String[]{"MANAGER", "EMPLOYEE"}) {
            assertTrue(RoleAccessPolicy.permits(role, path), role + " " + path);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
            // kho tệp và embed / route AI không mở cho role thường
            "/api/files", "/api/files/", "/api/files/upload", "/api/files/7", "/api/files/7/ocr", "/api/files/download/7",
            "/api/ai", "/api/ai/embed", "/api/ai/embed/7",
            "/api/ai/ask/voice/stream", "/api/ai/call/greeting", "/api/ai/call/turn",
            "/api/ai/conversations", "/api/ai/conversations/3f2a9c1e-77b0-4d1e-9a61-0a1b2c3d4e5f",
            // lách đường dẫn: dot-segment, mã hóa %, tham số ;, // thừa, dấu / cuối
            "/api/ai/ask/../embed", "/api/ai/ask/%2e%2e/embed", "/api/ai/ask%2f..%2fembed", "/api/ai/ask;x=1",
            "//api/files", "/api/%66iles", "/api/files;x=1", "/api/documents/../files", "/api/ai/conversations/../../files",
            "/api/ai/ask/", "/api/ai/call/greeting/x", "/"})
    void otherRolesAreDeniedFilesAndAiAdministration(String path) {
        for (String role : new String[]{"MANAGER", "EMPLOYEE"}) {
            assertFalse(RoleAccessPolicy.permits(role, path), role + " " + path);
        }
    }

    @Test
    void unknownOrMissingRoleIsNotTreatedAsAdmin() {
        for (String role : new String[]{null, "", " ", "admin", "Admin", "ADMIN ", "ROOT"}) {
            assertFalse(RoleAccessPolicy.permits(role, "/api/files"), String.valueOf(role));
            assertTrue(RoleAccessPolicy.permits(role, "/api/ai/ask/stream"), String.valueOf(role));
        }
    }

    @Test
    void missingPathIsDeniedForNonAdmin() {
        assertFalse(RoleAccessPolicy.permits("EMPLOYEE", null));
    }
}
