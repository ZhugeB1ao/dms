FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY department-service/pom.xml department-service/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f department-service/pom.xml dependency:go-offline || true

COPY department-service/src department-service/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f department-service/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /workspace/department-service/target/department-service-*.jar app.jar
EXPOSE 8082
ENTRYPOINT ["java", "-jar", "app.jar"]
