FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY common-security/pom.xml common-security/pom.xml
COPY common-security/src common-security/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f common-security/pom.xml install -DskipTests

COPY file-service/pom.xml file-service/pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f file-service/pom.xml dependency:go-offline || true

COPY file-service/src file-service/src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -f file-service/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app \
    && useradd --system --gid app --no-create-home app

COPY --from=build /workspace/file-service/target/file-service-*.jar app.jar

USER app
ENV JAVA_OPTS="-XX:MaxRAMPercentage=75"
EXPOSE 8086

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]
