package com.example.documentservice.config;

import io.swagger.v3.oas.annotations.OpenAPIDefinition;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.info.Info;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import io.swagger.v3.oas.annotations.servers.Server;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration
@EnableScheduling
@EnableConfigurationProperties({AttachmentProperties.class, OcrProperties.class})
@OpenAPIDefinition(
        info = @Info(title = "Document Service API", version = "1.0",
                description = "Quản lý văn bản (đến, đi, nội bộ). Gọi qua api-gateway với Bearer token."),
        servers = @Server(url = "http://localhost:9090", description = "api-gateway"),
        security = @SecurityRequirement(name = "bearerAuth"))
@SecurityScheme(name = "bearerAuth", type = SecuritySchemeType.HTTP, scheme = "bearer", bearerFormat = "JWT")
public class AppConfig implements WebMvcConfigurer {
    static {
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(Caller.class); // không hiện trong OpenAPI
    }

    private final String internalToken;
    private final String gatewaySecret;

    public AppConfig(@Value("${app.internal.token:}") String internalToken,
                     @Value("${app.security.gateway-secret:}") String gatewaySecret) {
        this.internalToken = internalToken;
        this.gatewaySecret = gatewaySecret;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new InternalAccessInterceptor(internalToken)).addPathPatterns("/internal/**");
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(new CallerResolver(gatewaySecret));
    }
}
