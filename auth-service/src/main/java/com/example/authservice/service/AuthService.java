package com.example.authservice.service;

import com.example.accountservice.grpc.AccountInfo;
import com.example.accountservice.grpc.Credentials;
import com.example.authservice.client.AccountClient;
import com.example.authservice.dto.*;
import com.example.authservice.entity.RefreshToken;
import com.example.authservice.repository.RefreshTokenRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;

/** Chỉ lo xác thực và cấp token. Dữ liệu tài khoản (mật khẩu, trạng thái, role) thuộc account-service. */
@Service
public class AuthService {
    private final RefreshTokenRepository refreshTokenRepository;
    private final AccountClient accounts;
    private final JwtService jwtService;
    private final PasswordEncoder passwordEncoder;
    private final TransactionTemplate transactions;

    @Value("${application.jwt.refresh-token-expiration}")
    private long refreshTokenExpiration;

    public AuthService(RefreshTokenRepository refreshTokenRepository, AccountClient accounts, JwtService jwtService,
                       PasswordEncoder passwordEncoder, TransactionTemplate transactions) {
        this.refreshTokenRepository = refreshTokenRepository;
        this.accounts = accounts;
        this.jwtService = jwtService;
        this.passwordEncoder = passwordEncoder;
        this.transactions = transactions;
    }

    public AuthResponse login(LoginRequest req) {
        if (req.username() == null || req.password() == null) throw badCredentials();
        Credentials credentials = accounts.credentials(req.username()).orElse(null);
        if (credentials == null || !passwordEncoder.matches(req.password(), credentials.getPasswordHash())) {
            Audit.log("auth.login-failed", req.username(), "reason=bad-credentials");
            throw badCredentials();
        }

        AccountInfo user = credentials.getAccount();
        if (!user.getActive()) {
            Audit.log("auth.login-failed", req.username(), "reason=inactive");
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account has been unactivated!");
        }

        String rawRefreshToken = UUID.randomUUID().toString();
        saveRefreshToken(user, rawRefreshToken);
        Audit.log("auth.login", req.username(), "userId=" + user.getId());
        return respond(user, rawRefreshToken);
    }

    @Transactional
    public void logout(RefreshTokenRequest req) {
        if (req == null || req.refreshToken() == null || req.refreshToken().isBlank()) {
            return;
        }
        String tokenHash = hashSha256(req.refreshToken());

        refreshTokenRepository.findByTokenHashForUpdate(tokenHash).ifPresent(token -> {
            if (!token.isRevoked() && !token.isExpired()) {
                token.setRevokedAt(Instant.now());
                refreshTokenRepository.save(token);
                accounts.bumpTokenVersion(token.getUserId());
                Audit.log("auth.logout", "user:" + token.getUserId(), "sessions=revoked");
            }
        });
    }

    public AuthResponse refreshToken(RefreshTokenRequest req) {
        if (req.refreshToken() == null || req.refreshToken().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Refresh token must not be blank!");
        }

        String tokenHash = hashSha256(req.refreshToken());
        // Hỏi account-service trước khi khóa dòng token, để account-service chậm thì không request nào phải chờ khóa.
        // Chỉ lấy userId, không nạp entity: lần đọc có khóa trong rotate phải thấy dữ liệu mới nhất.
        Optional<AccountInfo> account = refreshTokenRepository.findUserIdByTokenHash(tokenHash).flatMap(accounts::find);
        Rotation rotation = transactions.execute(status -> rotate(tokenHash, account));
        if (rotation.response() != null) return rotation.response();

        // Token đã dùng rồi: thu hồi mọi phiên (ngoài khóa). Chỉ khi token còn thuộc tokenVersion hiện tại,
        // tránh DoS từ token đã thu hồi ở phiên trước
        RefreshToken reused = rotation.reused();
        account.filter(u -> u.getTokenVersion() == reused.getTokenVersion())
                .ifPresent(u -> accounts.bumpTokenVersion(u.getId()));
        Audit.log("auth.token-reuse", "user:" + reused.getUserId(), "sessions=revoked");
        throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,
                "Security warning: Token has been used. All login session has been revoked!");
    }

    private record Rotation(AuthResponse response, RefreshToken reused) {}

    /** Chạy trong transaction và giữ khóa dòng token, nên không gọi service khác ở đây. */
    private Rotation rotate(String tokenHash, Optional<AccountInfo> account) {
        RefreshToken oldToken = refreshTokenRepository.findByTokenHashForUpdate(tokenHash)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Refresh token is invalid!"));
        if (oldToken.isExpired()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Refresh token has expired, please login again!");
        }

        if (oldToken.isRevoked() || oldToken.getReplacedBy() != null) {
            return new Rotation(null, oldToken);
        }

        AccountInfo user = account
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "User does not exist!"));

        if (!user.getActive()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account has been unactivated!");
        }

        // Account-service tăng token_version khi vô hiệu hóa/kích hoạt lại, đặt lại mật khẩu: refresh token cấp trước đó coi như bị thu hồi
        if (oldToken.getTokenVersion() != user.getTokenVersion()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Refresh token is invalid!");
        }

        String newRawRefreshToken = UUID.randomUUID().toString();
        RefreshToken newToken = saveRefreshToken(user, newRawRefreshToken);
        oldToken.setRevokedAt(Instant.now());
        oldToken.setReplacedBy(newToken.getId());
        refreshTokenRepository.save(oldToken);

        return new Rotation(respond(user, newRawRefreshToken), null);
    }

    // Sai username và sai mật khẩu phải cùng một thông báo để không lộ username nào tồn tại
    private static ResponseStatusException badCredentials() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Wrong Username or Password!");
    }

    private RefreshToken saveRefreshToken(AccountInfo user, String rawRefreshToken) {
        return refreshTokenRepository.save(RefreshToken.builder()
                .userId(user.getId())
                .tokenHash(hashSha256(rawRefreshToken))
                .tokenVersion(user.getTokenVersion())
                .expiresAt(Instant.now().plusMillis(refreshTokenExpiration))
                .build());
    }

    private AuthResponse respond(AccountInfo user, String rawRefreshToken) {
        return AuthResponse.of(jwtService.generateAccessToken(user), rawRefreshToken, user.getMustChangePassword());
    }

    private String hashSha256(String input) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] encodedhash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(encodedhash);
        } catch (NoSuchAlgorithmException e) {
            throw new RuntimeException("Error encrypt algorithm", e);
        }
    }
}
