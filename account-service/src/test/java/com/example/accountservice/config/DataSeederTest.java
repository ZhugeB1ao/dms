package com.example.accountservice.config;

import com.example.accountservice.entity.User;
import com.example.accountservice.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class DataSeederTest {
    @Test
    void passwordHashCanBeOverriddenPerAccount_blankKeepsTheDevDefault() {
        var users = mock(UserRepository.class);
        var env = new MockEnvironment()
                .withProperty("app.seed.admin-password-hash", "$2a$10$fromEnv")
                .withProperty("app.seed.manager-password-hash", "  ");

        new DataSeeder(users, env).run();

        var saved = ArgumentCaptor.forClass(User.class);
        verify(users, times(5)).save(saved.capture());
        assertThat(saved.getAllValues()).filteredOn(u -> u.getUsername().equals("admin"))
                .extracting(User::getPasswordHash).containsExactly("$2a$10$fromEnv");
        assertThat(saved.getAllValues()).filteredOn(u -> u.getUsername().equals("manager"))
                .extracting(User::getPasswordHash).allMatch(h -> h.startsWith("$2a$10$E52"));
        verify(users, times(5)).existsByUsername(any());
    }
}
