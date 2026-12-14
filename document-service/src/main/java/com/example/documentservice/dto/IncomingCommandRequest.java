package com.example.documentservice.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;

/** assign cần assigneeId, instructions (không gửi dueAt thì giữ hạn đã đăng ký); accept không cần gì; complete cần result. */
public record IncomingCommandRequest(
        @NotNull Action action,
        Long assigneeId,
        @Size(max = 1000) String instructions,
        Instant dueAt,
        @Size(max = 1000) String result
) {
    public enum Action {
        @JsonProperty("assign") ASSIGN,
        @JsonProperty("accept") ACCEPT,
        @JsonProperty("complete") COMPLETE
    }
}
