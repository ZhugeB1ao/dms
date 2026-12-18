package com.example.category_service;

import com.example.category_service.dto.CategoryRequest;
import com.example.category_service.entity.Category;
import com.example.category_service.entity.CategoryType;
import com.example.category_service.exception.DuplicateResourceException;
import com.example.category_service.repository.CategoryRepository;
import com.example.category_service.service.CategoryService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CategoryServiceTest {

    private final CategoryRepository repository = mock(CategoryRepository.class);
    private final CategoryService service = new CategoryService(repository);

    private static Category category(long id, CategoryType type, String code, String symbol) {
        Category c = new Category(type, code, code, symbol);
        ReflectionTestUtils.setField(c, "id", id);
        return c;
    }

    @Test
    void docTypeSymbolMustBeUnique_alsoAgainstACodeUsedAsSymbol() {
        when(repository.findAllByFilter(CategoryType.DOC_TYPE, null)).thenReturn(List.of(
                category(1, CategoryType.DOC_TYPE, "CV", null), category(2, CategoryType.DOC_TYPE, "TB", "TB")));

        assertThrows(DuplicateResourceException.class,
                () -> service.createCategory(new CategoryRequest(CategoryType.DOC_TYPE, "CV2", "Công văn 2", "cv")));
        verify(repository, never()).save(any());

        when(repository.findById(2L)).thenReturn(Optional.of(category(2, CategoryType.DOC_TYPE, "TB", "TB")));
        assertThrows(DuplicateResourceException.class,
                () -> service.updateCategory(2L, new CategoryRequest(CategoryType.DOC_TYPE, "TB", "Thông báo", "CV")));
    }

    @Test
    void oldDuplicateCanStillBeRenamed_butTypeCannotChange() {
        when(repository.findAllByFilter(CategoryType.DOC_TYPE, null)).thenReturn(List.of(
                category(1, CategoryType.DOC_TYPE, "CV", "CV"), category(2, CategoryType.DOC_TYPE, "CV2", "CV")));
        when(repository.findById(2L)).thenReturn(Optional.of(category(2, CategoryType.DOC_TYPE, "CV2", "CV")));

        assertEquals("Tên mới",
                service.updateCategory(2L, new CategoryRequest(CategoryType.DOC_TYPE, "CV2", "Tên mới", "CV")).name());
        assertThrows(DuplicateResourceException.class,
                () -> service.updateCategory(2L, new CategoryRequest(CategoryType.FIELD, "CV2", "Tên mới", "CV")));
    }

    @Test
    void reactivateCategorySetsActiveTrue() {
        Category cat = category(1, CategoryType.DOC_TYPE, "CV", "CV");
        cat.setActive(false);
        when(repository.findById(1L)).thenReturn(Optional.of(cat));

        assertTrue(service.reactivateCategory(1L).isActive());
    }
}
