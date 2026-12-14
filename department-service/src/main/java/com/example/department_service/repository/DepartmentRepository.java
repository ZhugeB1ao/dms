package com.example.department_service.repository;

import com.example.department_service.entity.Department;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface DepartmentRepository extends JpaRepository<Department, Long> {

    List<Department> findAllByOrderByIdAsc();

    List<Department> findAllByIsActiveTrueOrderByIdAsc();

    boolean existsByCodeIgnoreCase(String code);

    boolean existsByCodeIgnoreCaseAndIdNot(String code, Long id);

    boolean existsByParentIdAndIsActiveTrue(Long parentId);

    /**
     * Khóa cả cây đến hết transaction: hai lệnh đổi đơn vị cha cùng lúc (A dưới B, B dưới A) phải kiểm tra lần lượt.
     * shortcut: khóa mọi đơn vị, đủ cho cây nhỏ chỉ Admin sửa; cây lớn thì khóa theo nhánh.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from Department d order by d.id")
    List<Department> lockAll();
}
