package com.example.accountservice;

import com.example.accountservice.client.DepartmentClient;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.net.InetSocketAddress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class DepartmentClientTest {
    @Test
    void asksDepartmentServiceWithGatewayIdentity_andAnswers503WhenItIsDown() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/departments/active", exchange -> {
            boolean trusted = "EMPLOYEE".equals(exchange.getRequestHeaders().getFirst("X-User-Role"))
                    && "s3cret".equals(exchange.getRequestHeaders().getFirst("X-Gateway-Secret"));
            byte[] body = "[{\"id\":2,\"code\":\"HCNS\"}]".getBytes();
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(trusted ? 200 : 401, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        var client = new DepartmentClient("http://127.0.0.1:" + server.getAddress().getPort(), "s3cret");

        assertThat(client.isActive(2)).isTrue();
        assertThat(client.isActive(9999)).isFalse();

        server.stop(0);
        assertThatThrownBy(() -> client.isActive(2)).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("503");
    }
}
