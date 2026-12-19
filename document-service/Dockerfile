FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY document-service/pom.xml document-service/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f document-service/pom.xml dependency:go-offline || true

COPY document-service/src document-service/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f document-service/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /workspace/document-service/target/document-service-*.jar app.jar
EXPOSE 8085
ENTRYPOINT ["java", "-jar", "app.jar"]
