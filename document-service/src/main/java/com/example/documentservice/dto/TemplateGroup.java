package com.example.documentservice.dto;

import java.util.List;

/** Các mẫu của một loại văn bản. */
public record TemplateGroup(long docTypeId, List<TemplateResponse> templates) {}
