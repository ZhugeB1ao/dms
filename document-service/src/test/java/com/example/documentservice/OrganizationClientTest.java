package com.example.documentservice;

import com.example.documentservice.client.OrganizationClient;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** OrganizationClient thật với một HTTP server giả đóng vai organization-service. */
class OrganizationClientTest {
    @Test
    void activeName_sendsGatewayHeaders_andFailureIs503() throws Exception {
        var seen = new StringBuilder();
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/api/organizations/active", ex -> {
            seen.append(ex.getRequestHeaders().getFirst("X-User-Role")).append('/')
                    .append(ex.getRequestHeaders().getFirst("X-Gateway-Secret"));
            byte[] body = "[{\"id\":5,\"name\":\"Sở GD&ĐT\",\"address\":null,\"isActive\":true}]".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
        var client = new OrganizationClient("http://localhost:" + server.getAddress().getPort(), "tok", "secret");
        try {
            assertThat(client.activeName(5)).contains("Sở GD&ĐT");
            assertThat(seen).hasToString("EMPLOYEE/secret");
            assertThat(client.activeName(6)).isEmpty();
        } finally {
            server.stop(0);
        }
        assertThatThrownBy(() -> client.activeName(5)).isInstanceOf(ResponseStatusException.class);
    }
}
