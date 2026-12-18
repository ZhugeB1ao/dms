package com.hsu.gateway;

import com.hsu.gateway.filter.JwtAuthFilter;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.cloud.gateway.server.mvc.config.GatewayMvcProperties;
import org.springframework.cloud.gateway.server.mvc.config.RouteProperties;
import org.springframework.context.ApplicationContext;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.function.ServerRequest;
import org.springframework.web.servlet.function.ServerResponse;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ApiGatewayApplicationTests {

	@Autowired
	private GatewayMvcProperties gatewayMvcProperties;

	@Autowired
	@Qualifier("gatewayCompositeRouterFunction")
	private RouterFunction<ServerResponse> gatewayCompositeRouterFunction;

	@Autowired
	private JwtAuthFilter jwtAuthFilter;

	@Autowired
	private ApplicationContext applicationContext;

	@Value("${local.server.port}")
	int port;

	final HttpClient http = HttpClient.newHttpClient();

	@Test
	void contextLoads() {
	}

	@Test
	void dossierRoutesAreConfiguredUnderDocumentServiceRoute() {
		RouteProperties documentServiceRoute = gatewayMvcProperties.getRoutes().stream()
				.filter(route -> "document-service".equals(route.getId()))
				.findFirst()
				.orElseThrow();

		assertThat(documentServiceRoute.getUri()).isEqualTo(URI.create("http://localhost:8085"));
		assertThat(documentServiceRoute.getPredicates())
				.flatMap(predicate -> predicate.getArgs().values())
				.contains("/api/documents", "/api/documents/**", "/api/dossiers", "/api/dossiers/**");

		assertThat(gatewayCompositeRouterFunction.route(
				ServerRequest.create(new MockHttpServletRequest("GET", "/api/documents"), List.of())))
				.isPresent();
		assertThat(gatewayCompositeRouterFunction.route(
				ServerRequest.create(new MockHttpServletRequest("GET", "/api/dossiers"), List.of())))
				.isPresent();
		assertThat(gatewayCompositeRouterFunction.route(
				ServerRequest.create(new MockHttpServletRequest("GET", "/api/dossiers/42/documents"), List.of())))
				.isPresent();
	}

	@Test
	void dossierEndpointsRequireJwtAuthentication() throws Exception {
		for (String path : List.of("/api/dossiers", "/api/dossiers/42")) {
			MockHttpServletRequest request = new MockHttpServletRequest("GET", path);
			MockHttpServletResponse response = new MockHttpServletResponse();
			MockFilterChain filterChain = new MockFilterChain();

			jwtAuthFilter.doFilter(request, response, filterChain);

			assertThat(response.getStatus()).isEqualTo(401);
			assertThat(filterChain.getRequest()).isNull();
		}
	}

	@Test
	void internalPathsAreNotRouted() {
		for (String[] methodAndPath : List.of(
				new String[]{"GET", "/internal/attachments/1/content"},
				new String[]{"PUT", "/internal/attachments/1/ocr"},
				new String[]{"GET", "/api/internal/attachments/1/content"}
		)) {
			assertThat(gatewayCompositeRouterFunction.route(
					ServerRequest.create(new MockHttpServletRequest(methodAndPath[0], methodAndPath[1]), List.of())))
					.isEmpty();
		}
	}

	@Test
	void aiRoutesOnlyExposeSupportedEndpoints() {
		for (String[] methodAndPath : List.of(
				new String[]{"GET", "/api/ai/health"},
				new String[]{"POST", "/api/ai/ask"},
				new String[]{"POST", "/api/ai/ask/stream"},
				new String[]{"POST", "/api/ai/stt"},
				new String[]{"POST", "/api/ai/tts"},
				new String[]{"POST", "/api/ai/embed"},
				new String[]{"DELETE", "/api/ai/embed/42"}
		)) {
			assertThat(gatewayCompositeRouterFunction.route(
					ServerRequest.create(new MockHttpServletRequest(methodAndPath[0], methodAndPath[1]), List.of())))
					.as("Expected route for %s %s", methodAndPath[0], methodAndPath[1])
					.isPresent();
		}

		for (String[] removedEndpoint : List.of(
				new String[]{"GET", "/api/ai/conversations"},
				new String[]{"GET", "/api/ai/conversations/123"},
				new String[]{"POST", "/api/ai/ask/voice/stream"}
		)) {
			assertThat(gatewayCompositeRouterFunction.route(
					ServerRequest.create(new MockHttpServletRequest(removedEndpoint[0], removedEndpoint[1]), List.of())))
					.as("Expected no route for %s %s", removedEndpoint[0], removedEndpoint[1])
					.isEmpty();
		}
	}

	@Test
	void rateLimitFilterIsNotRegistered() {
		assertThat(applicationContext.getBeanNamesForType(OncePerRequestFilter.class))
				.doesNotContain("rateLimitFilter");
	}

	@Test
	void actuatorOnlyExposesMinimalHealthWithoutDetails() throws Exception {
		for (String path : new String[]{"/actuator/gateway/routes", "/actuator/info", "/actuator/metrics"}) {
			HttpResponse<String> blocked = http.send(
					HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET().build(),
					HttpResponse.BodyHandlers.ofString()
			);
			assertEquals(401, blocked.statusCode(), path);
		}

		HttpResponse<String> healthRes = http.send(
				HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/actuator/health")).GET().build(),
				HttpResponse.BodyHandlers.ofString()
		);
		assertEquals(200, healthRes.statusCode());
		assertFalse(healthRes.body().contains("components"), healthRes.body());
	}

}
