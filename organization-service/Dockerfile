FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY organization-service/pom.xml organization-service/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f organization-service/pom.xml dependency:go-offline || true

COPY organization-service/src organization-service/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f organization-service/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /workspace/organization-service/target/organization-service-*.jar app.jar
EXPOSE 8083
ENTRYPOINT ["java", "-jar", "app.jar"]
