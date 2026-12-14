package com.example.documentservice.dto;

/** Một tài khoản (id, tên đăng nhập): người được phép nhận công văn đến, hoặc người xuất hiện trên văn bản. */
public record AssigneeResponse(long id, String name) {}
