package com.example.categoryservice.service;

import com.example.categoryservice.dto.CategoryRequest;
import com.example.categoryservice.dto.CategoryResponse;
import com.example.categoryservice.entity.Category;
import com.example.categoryservice.entity.CategoryType;
import com.example.categoryservice.exception.DuplicateResourceException;
import com.example.categoryservice.exception.ResourceNotFoundException;
import com.example.categoryservice.repository.CategoryRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class CategoryService {

    private final CategoryRepository categoryRepository;

    public CategoryService(CategoryRepository categoryRepository) {
        this.categoryRepository = categoryRepository;
    }

    // 1. Lấy danh sách (hỗ trợ lọc type, lọc activeOnly)
    @Transactional(readOnly = true)
    public List<CategoryResponse> getCategories(CategoryType type, Boolean activeOnly) {
        return categoryRepository.findAllByFilter(type, activeOnly)
                .stream()
                .map(CategoryResponse::fromEntity)
                .toList();
    }

    // 2. Thêm mới danh mục
    @Transactional
    public CategoryResponse createCategory(CategoryRequest request) {
        String normalizedCode = request.code().trim().toUpperCase();

        if (categoryRepository.existsByTypeAndCodeIgnoreCase(request.type(), normalizedCode)) {
            throw new DuplicateResourceException(
                    "Category code '" + normalizedCode + "' already exists in group " + request.type()
            );
        }

        requireUniqueSymbol(request.type(), effectiveSymbol(request.symbol(), normalizedCode), null);

        Category category = new Category(
                request.type(),
                normalizedCode,
                request.name().trim(),
                request.symbol() != null ? request.symbol().trim() : null
        );

        return CategoryResponse.fromEntity(categoryRepository.save(category));
    }

    // 3. Cập nhật danh mục
    @Transactional
    public CategoryResponse updateCategory(Long id, CategoryRequest request) {
        Category category = categoryRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Category not found with id: " + id));

        // Nơi khác tham chiếu danh mục theo id: đổi nhóm làm văn bản cũ trỏ sang sai loại dữ liệu
        if (category.getType() != request.type()) {
            throw new DuplicateResourceException("Cannot change category type after creation; deactivate it and create a new category instead");
        }

        String normalizedCode = request.code().trim().toUpperCase();

        if (categoryRepository.existsByTypeAndCodeIgnoreCaseAndIdNot(request.type(), normalizedCode, id)) {
            throw new DuplicateResourceException(
                    "Category code '" + normalizedCode + "' already exists in group " + request.type()
            );
        }

        // Chỉ kiểm khi ký hiệu đổi: danh mục cũ lỡ trùng vẫn sửa được tên
        String symbol = effectiveSymbol(request.symbol(), normalizedCode);
        if (!symbol.equalsIgnoreCase(effectiveSymbol(category.getSymbol(), category.getCode()))) {
            requireUniqueSymbol(request.type(), symbol, id);
        }

        category.setCode(normalizedCode);
        category.setName(request.name().trim());
        category.setSymbol(request.symbol() != null ? request.symbol().trim() : null);

        return CategoryResponse.fromEntity(category);
    }

    // 4. Ngưng dùng danh mục (Soft-disable, không xóa)
    @Transactional
    public CategoryResponse deactivateCategory(Long id) {
        Category category = categoryRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Category not found with id: " + id));

        category.setActive(false);
        return CategoryResponse.fromEntity(category);
    }

    // 5. Kích hoạt lại danh mục đã ngưng dùng
    @Transactional
    public CategoryResponse reactivateCategory(Long id) {
        Category category = categoryRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Category not found with id: " + id));

        category.setActive(true);
        return CategoryResponse.fromEntity(category);
    }

    /** Ký hiệu in trong số hiệu văn bản: symbol, không có thì dùng mã (giống CatalogClient của document-service). */
    private static String effectiveSymbol(String symbol, String code) {
        return symbol == null || symbol.isBlank() ? code : symbol.trim();
    }

    /**
     * Số hiệu đếm theo loại văn bản nhưng in theo ký hiệu, nên hai loại cùng ký hiệu sẽ cấp trùng số. Tính cả loại đã ngưng dùng.
     * shortcut: kiểm rồi ghi, không chặn hai Admin tạo cùng lúc; thêm unique index khi dữ liệu cũ đã hết ký hiệu trùng.
     */
    private void requireUniqueSymbol(CategoryType type, String symbol, Long selfId) {
        if (type != CategoryType.DOC_TYPE) return;
        boolean taken = categoryRepository.findAllByFilter(CategoryType.DOC_TYPE, null).stream()
                .anyMatch(c -> !c.getId().equals(selfId) && effectiveSymbol(c.getSymbol(), c.getCode()).equalsIgnoreCase(symbol));
        if (taken) throw new DuplicateResourceException("Symbol '" + symbol + "' is already used by another document type");
    }
}