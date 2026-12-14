package com.example.documentservice;

import com.example.documentservice.client.DepartmentClient;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** DepartmentClient thật với một HTTP server giả đóng vai department-service. */
class DepartmentClientTest {
    @Test
    void activeName_sendsGatewayHeaders_andFailureIs503() throws Exception {
        var seen = new StringBuilder();
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/api/departments/active", ex -> {
            seen.append(ex.getRequestHeaders().getFirst("X-User-Role")).append('/')
                    .append(ex.getRequestHeaders().getFirst("X-Gateway-Secret"));
            byte[] body = "[{\"id\":2,\"code\":\"PHC\",\"name\":\"Phòng Hành chính\",\"parentId\":null,\"isActive\":true}]"
                    .getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
        var client = new DepartmentClient("http://localhost:" + server.getAddress().getPort(), "tok", "secret");
        try {
            assertThat(client.activeName(2)).contains("Phòng Hành chính");
            assertThat(seen).hasToString("EMPLOYEE/secret");
            assertThat(client.activeName(99)).isEmpty();
            assertThat(client.activeNames()).containsEntry(2L, "Phòng Hành chính");
        } finally {
            server.stop(0);
        }
        assertThatThrownBy(() -> client.activeName(2)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(client::activeNames).isInstanceOf(ResponseStatusException.class);
    }
}
