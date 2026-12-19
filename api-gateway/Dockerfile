FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY api-gateway/pom.xml api-gateway/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f api-gateway/pom.xml dependency:go-offline || true

COPY api-gateway/src api-gateway/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f api-gateway/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /workspace/api-gateway/target/api-gateway-*.jar app.jar
EXPOSE 9090
ENV JAVA_OPTS="-XX:MaxRAMPercentage=75"
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]
