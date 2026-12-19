package com.example.categoryservice.dto;

import com.example.categoryservice.entity.CategoryType;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record CategoryRequest(
        @NotNull(message = "Category type is required")
        CategoryType type,

        @NotBlank(message = "Category code is required")
        @Size(max = 50, message = "Category code must not exceed 50 characters")
        String code,

        @NotBlank(message = "Category name is required")
        @Size(max = 255, message = "Category name must not exceed 255 characters")
        String name,

        @Size(max = 20, message = "Symbol must not exceed 20 characters")
        String symbol
) {
}