FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY account-service/pom.xml account-service/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f account-service/pom.xml dependency:go-offline || true

COPY account-service/src account-service/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f account-service/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /workspace/account-service/target/account-service-*.jar app.jar
EXPOSE 8084
ENTRYPOINT ["java", "-jar", "app.jar"]
