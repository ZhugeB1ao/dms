package com.example.fileservice;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

// Loads application context with H2 (does not touch real Postgres / RabbitMQ / object storage)
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:file_service;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.rabbitmq.listener.simple.auto-startup=false",
        "reconcile.initial-delay=PT24H",
        "ocr.recovery-initial-delay=PT24H",
        "storage.endpoint=http://127.0.0.1:1"
})
class FileServiceApplicationTests {

    @Test
    void contextLoads() {
    }

}
