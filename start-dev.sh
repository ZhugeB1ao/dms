#!/usr/bin/env bash
# ==============================================================================
# HSU Document Management System - Runner Script Môi Trường Dev Cục Bộ
# Chạy Databases/Infra (Postgres, RabbitMQ, MinIO, Qdrant) + ocr-worker (có sẵn Tesseract) qua Docker.
# Toàn bộ 7 Java services + ai-service + FE Vite chạy trực tiếp trên máy.
# Tùy chọn: --no-ai (bỏ ai-service & qdrant), --lite (bỏ cả ocr-worker & ai-service).
# ==============================================================================

set -eo pipefail

DOCS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$DOCS_DIR/.logs"
PID_FILE="$LOG_DIR/dev.pids"
COMPOSE_FILE="$DOCS_DIR/docker-compose.db.yml"
RUN_OCR=1
RUN_AI=1

# Màu hiển thị console
CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m' # No Color

mkdir -p "$LOG_DIR"

# Nạp biến môi trường từ docs/.env nếu có (VD: GROQ_API_KEY, GEMINI_API_KEY, ELEVENLABS_API_KEY)
load_env() {
  if [ -f "$DOCS_DIR/.env" ]; then
    set -a
    # shellcheck disable=SC1091
    source "$DOCS_DIR/.env"
    set +a
    echo -e "${CYAN}→ Đã nạp cấu hình từ:${NC} ${GREEN}$DOCS_DIR/.env${NC}"
  fi
}

# ------------------------------------------------------------------------------
# 1. Phát hiện Java 21
# ------------------------------------------------------------------------------
setup_java() {
  if [ -x "/usr/libexec/java_home" ]; then
    local j21
    j21="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
    if [ -n "$j21" ]; then
      export JAVA_HOME="$j21"
      export PATH="$JAVA_HOME/bin:$PATH"
    fi
  fi

  if ! command -v java >/dev/null 2>&1; then
    echo -e "${RED}[LỖI] Không tìm thấy lệnh java trên máy. Vui lòng cài đặt OpenJDK 21.${NC}"
    exit 1
  fi

  local version
  version="$(java -version 2>&1 | awk -F '"' '/version/ {print $2}')"
  echo -e "${CYAN}→ Java Runtime:${NC} ${GREEN}${version}${NC} (JAVA_HOME=${JAVA_HOME:-system})"
}

# ------------------------------------------------------------------------------
# 2. Kiểm tra Docker Daemon
# ------------------------------------------------------------------------------
check_docker() {
  if ! docker info >/dev/null 2>&1; then
    echo -e "${YELLOW}[!] Docker daemon chưa khởi động.${NC}"
    if [ "$(uname)" = "Darwin" ]; then
      echo -e "${CYAN}→ Đang mở Docker Desktop trên macOS...${NC}"
      open -a Docker 2>/dev/null || true
      echo -n "Đang đợi Docker sẵn sàng"
      for i in {1..30}; do
        if docker info >/dev/null 2>&1; then
          echo -e " ${GREEN}OK${NC}"
          return 0
        fi
        echo -n "."
        sleep 1
      done
    fi
    echo -e "\n${RED}[LỖI] Không thể kết nối tới Docker API. Vui lòng bật Docker Desktop rồi chạy lại.${NC}"
    exit 1
  fi
}

# ------------------------------------------------------------------------------
# 3. Khởi động Databases qua Docker
# ------------------------------------------------------------------------------
is_port_open() {
  # Git Bash có /dev/tcp ngay cả khi máy chưa cài netcat; kiểm cả ::1 vì Vite trên macOS nghe IPv6.
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}

start_databases() {
  echo -e "\n${BOLD}${CYAN}=== [1/4] KHỞI ĐỘNG CÁC DATABASE & INFRA TRÊN DOCKER ===${NC}"
  docker compose -f "$COMPOSE_FILE" up -d --wait
  docker compose -f "$DOCS_DIR/docker-compose.yml" up -d minio minio-init
  if [ "$RUN_AI" -eq 1 ]; then
    docker compose -f "$COMPOSE_FILE" --profile ai up -d --wait file-postgres
    docker compose -f "$DOCS_DIR/docker-compose.yml" --profile ai up -d qdrant
  fi

  echo -n "Đang kiểm tra kết nối PostgreSQL, RabbitMQ, MinIO"
  [ "$RUN_AI" -eq 1 ] && echo -n ", File DB & Qdrant"
  local ports=(5433 5434 5435 5436 5437 5438 5672 9000)
  [ "$RUN_AI" -eq 1 ] && ports+=(5439 6333)
  for port in "${ports[@]}"; do
    local ok=0
    for i in {1..20}; do
      if is_port_open "$port"; then
        ok=1
        break
      fi
      echo -n "."
      sleep 1
    done
    [ "$ok" -eq 1 ] || { echo -e "\n${RED}[LỖI] Cổng DB/Infra $port không sẵn sàng.${NC}"; exit 1; }
  done
  echo -e " ${GREEN}SẴN SÀNG!${NC}"
  echo -e "  • category_db:     ${GREEN}localhost:5433${NC}"
  echo -e "  • department_db:   ${GREEN}localhost:5434${NC}"
  echo -e "  • organization_db: ${GREEN}localhost:5435${NC}"
  echo -e "  • auth_db:         ${GREEN}localhost:5436${NC}"
  echo -e "  • account_db:      ${GREEN}localhost:5437${NC}"
  echo -e "  • document_db:     ${GREEN}localhost:5438${NC}"
  echo -e "  • rabbitmq:        ${GREEN}localhost:5672${NC} (UI :15672)"
  echo -e "  • minio:           ${GREEN}localhost:9000${NC} (console :9001)"
  if [ "$RUN_AI" -eq 1 ]; then
    echo -e "  • file_service DB: ${GREEN}localhost:5439${NC}"
    echo -e "  • qdrant:          ${GREEN}localhost:6333${NC}"
  fi
}

# ------------------------------------------------------------------------------
# 4. Chạy một service Java (dùng JAR nếu có để siêu nhẹ, fallback mvnw)
# ------------------------------------------------------------------------------
run_java_service() {
  local name="$1"
  local dir="$2"
  local log_file="$LOG_DIR/${name}.log"
  shift 2
  local env_vars=("$@")

  chmod +x "$dir/mvnw" 2>/dev/null || true

  local jar_file
  jar_file="$(find "$dir/target" -maxdepth 1 -name "*.jar" ! -name "*.original" 2>/dev/null | head -n 1 || true)"
  if [ -n "$jar_file" ]; then
    local ref="$jar_file"
    [ -f "${jar_file}.original" ] && [ "$jar_file" -ot "${jar_file}.original" ] && ref="${jar_file}.original"
    if [ -n "$(find "$dir/src/main" "$dir/pom.xml" -newer "$ref" -print -quit 2>/dev/null || true)" ]; then
      echo -e "    ${YELLOW}[!] JAR của $name cũ hơn mã nguồn — chạy ./start-dev.sh build để cập nhật.${NC}"
    fi
  fi

  (
    cd "$dir"
    for e in "${env_vars[@]}"; do
      export "$e"
    done

    if [ -n "$jar_file" ] && [ -f "$jar_file" ]; then
      exec java -Xmx256m -Xms64m -XX:+UseG1GC -jar "$jar_file" > "$log_file" 2>&1
    else
      exec ./mvnw spring-boot:run -Dspring-boot.run.jvmArguments="-Xmx256m -Xms64m -XX:+UseG1GC" > "$log_file" 2>&1
    fi
  ) &
  local pid=$!
  echo "$pid" >> "$PID_FILE"
}

# ------------------------------------------------------------------------------
# 5. Khởi động 7 dịch vụ Backend Java (chạy trực tiếp trong docs/)
# ------------------------------------------------------------------------------
start_backend() {
  local check_ports=(8080 8081 8082 8083 8084 8085 9090 9091 9092 5173)
  [ "$RUN_AI" -eq 1 ] && check_ports+=(8000 8086)
  local busy_ports=()
  for port in "${check_ports[@]}"; do
    if is_port_open "$port"; then
      busy_ports+=("$port")
    fi
  done
  if [ "${#busy_ports[@]}" -gt 0 ]; then
    echo -e "\n${RED}[LỖI] Cổng đang bị chiếm: ${busy_ports[*]}.${NC}"
    echo -e "${YELLOW}Chạy ./start-dev.sh stop hoặc kiểm tra bằng lsof -i :<cổng> trước khi khởi chạy.${NC}"
    exit 1
  fi

  trap 'cleanup; exit 130' INT
  trap 'cleanup; exit 143' TERM
  trap cleanup EXIT
  echo -e "\n${BOLD}${CYAN}=== [2/4] KHỞI ĐỘNG CÁC SERVICE BACKEND (JAVA) ===${NC}"
  : > "$PID_FILE"
  local common_jar="$HOME/.m2/repository/com/example/common-security/0.0.1-SNAPSHOT/common-security-0.0.1-SNAPSHOT.jar"
  if [ ! -f "$common_jar" ] || [ -n "$(find "$DOCS_DIR/common-security/src" "$DOCS_DIR/common-security/pom.xml" -newer "$common_jar" -print -quit 2>/dev/null)" ]; then
    echo -e "  • Đang cài thư viện dùng chung ${BOLD}common-security${NC} vào Maven local..."
    (cd "$DOCS_DIR/common-security" && ./mvnw -B -q install -DskipTests)
  fi
  local gw_secret="${GATEWAY_SHARED_SECRET:-hsu-dev-gateway-secret-2026}"
  local internal_token="${INTERNAL_TOKEN:-hsu-dev-internal-token-2026}"
  local identity_key="${IDENTITY_SIGNING_KEY:-hsu-dev-identity-key-2026}"

  echo -e "  • Đang chạy ${BOLD}auth-service${NC} (Port 8081, gRPC 9091)..."
  run_java_service "auth" "$DOCS_DIR/auth-service" \
    "SERVER_PORT=8081" \
    "GRPC_SERVER_PORT=9091" \
    "ACCOUNT_GRPC_HOST=localhost" \
    "ACCOUNT_GRPC_PORT=9092" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5436/auth_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=Bao1234567890@" \
    "APPLICATION_JWT_SECRET_KEY=${JWT_SECRET_KEY:-404E635266556A586E3272357538782F413F4428472B4B6250645367566B5970}"

  echo -e "  • Đang chạy ${BOLD}account-service${NC} (Port 8084, gRPC 9092)..."
  run_java_service "account" "$DOCS_DIR/account-service" \
    "SERVER_PORT=8084" \
    "GRPC_SERVER_PORT=9092" \
    "AUTH_GRPC_HOST=localhost" \
    "AUTH_GRPC_PORT=9091" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5437/account_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=postgres" \
    "APP_SEED_ENABLED=true" \
    "IDENTITY_SIGNING_KEY=$identity_key" \
    "APP_SECURITY_GATEWAY_SECRET=$gw_secret"

  echo -e "  • Đang chạy ${BOLD}category-service${NC} (Port 8080)..."
  run_java_service "category" "$DOCS_DIR/category-service" \
    "SERVER_PORT=8080" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5433/category_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=postgres" \
    "APP_SECURITY_MOCK_ENABLED=false" \
    "APP_SECURITY_GATEWAY_SECRET=$gw_secret"

  echo -e "  • Đang chạy ${BOLD}department-service${NC} (Port 8082)..."
  run_java_service "department" "$DOCS_DIR/department-service" \
    "SERVER_PORT=8082" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5434/department_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=postgres" \
    "APP_SECURITY_MOCK_ENABLED=false" \
    "APP_SECURITY_GATEWAY_SECRET=$gw_secret" \
    "APP_ACCOUNT_GRPC_ENABLED=true" \
    "APP_ACCOUNT_GRPC_HOST=localhost" \
    "APP_ACCOUNT_GRPC_PORT=9092"

  echo -e "  • Đang chạy ${BOLD}organization-service${NC} (Port 8083)..."
  run_java_service "organization" "$DOCS_DIR/organization-service" \
    "SERVER_PORT=8083" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5435/organization_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=postgres" \
    "APP_SECURITY_MOCK_ENABLED=false" \
    "APP_SECURITY_GATEWAY_SECRET=$gw_secret"

  echo -e "  • Đang chạy ${BOLD}document-service${NC} (Port 8085)..."
  run_java_service "document" "$DOCS_DIR/document-service" \
    "SERVER_PORT=8085" \
    "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5438/document_db" \
    "SPRING_DATASOURCE_USERNAME=postgres" \
    "SPRING_DATASOURCE_PASSWORD=postgres" \
    "CATEGORY_SERVICE_URL=http://localhost:8080" \
    "APP_SECURITY_GATEWAY_SECRET=$gw_secret" \
    "MINIO_ENDPOINT=${MINIO_ENDPOINT:-http://localhost:9000}" \
    "MINIO_PUBLIC_ENDPOINT=${MINIO_PUBLIC_ENDPOINT:-http://localhost:9000}" \
    "MINIO_ACCESS_KEY=${MINIO_ROOT_USER:-minioadmin}" \
    "MINIO_SECRET_KEY=${MINIO_ROOT_PASSWORD:-minioadmin}" \
    "MINIO_BUCKET=${MINIO_BUCKET:-attachments}" \
    "RABBITMQ_HOST=${RABBITMQ_HOST:-localhost}" \
    "RABBITMQ_PORT=${RABBITMQ_PORT:-5672}" \
    "RABBITMQ_USER=${RABBITMQ_USER:-guest}" \
    "RABBITMQ_PASSWORD=${RABBITMQ_PASSWORD:-guest}" \
    "INTERNAL_TOKEN=$internal_token"

  if [ "$RUN_AI" -eq 1 ]; then
    echo -e "  • Đang chạy ${BOLD}file-service${NC} (Port 8086)..."
    run_java_service "file" "$DOCS_DIR/file-service" \
      "SERVER_PORT=8086" \
      "SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5439/file_service" \
      "SPRING_DATASOURCE_USERNAME=postgres" \
      "SPRING_DATASOURCE_PASSWORD=postgres" \
      "SPRING_RABBITMQ_HOST=${RABBITMQ_HOST:-localhost}" \
      "SPRING_RABBITMQ_USERNAME=${RABBITMQ_USER:-guest}" \
      "SPRING_RABBITMQ_PASSWORD=${RABBITMQ_PASSWORD:-guest}" \
      "STORAGE_ENDPOINT=${MINIO_ENDPOINT:-http://localhost:9000}" \
      "STORAGE_ACCESS_KEY=${MINIO_ROOT_USER:-minioadmin}" \
      "STORAGE_SECRET_KEY=${MINIO_ROOT_PASSWORD:-minioadmin}" \
      "STORAGE_BUCKET=${MINIO_BUCKET:-attachments}" \
      "INTERNAL_TOKEN=$internal_token" \
      "IDENTITY_SIGNING_KEY=$identity_key"
  fi

  echo -e "  • Đang chạy ${BOLD}api-gateway${NC} (Port 9090)..."
  run_java_service "gateway" "$DOCS_DIR/api-gateway" \
    "SERVER_PORT=9090" \
    "AUTH_SERVICE_URL=http://localhost:8081" \
    "ACCOUNT_SERVICE_URL=http://localhost:8084" \
    "CATEGORY_SERVICE_URL=http://localhost:8080" \
    "DEPARTMENT_SERVICE_URL=http://localhost:8082" \
    "ORGANIZATION_SERVICE_URL=http://localhost:8083" \
    "DOCUMENT_SERVICE_URL=http://localhost:8085" \
    "FILE_SERVICE_URL=http://localhost:8086" \
    "AI_SERVICE_URL=http://localhost:8000" \
    "AUTH_GRPC_HOST=localhost" \
    "AUTH_GRPC_PORT=9091" \
    "GATEWAY_SHARED_SECRET=$gw_secret" \
    "IDENTITY_SIGNING_KEY=$identity_key"

  echo -n "Đang đợi các service backend lắng nghe cổng"
  local sv_ports=(8080 8081 8082 8083 8084 8085 9090 9091 9092)
  [ "$RUN_AI" -eq 1 ] && sv_ports+=(8086)
  for port in "${sv_ports[@]}"; do
    local ok=0
    for i in {1..75}; do
      if is_port_open "$port"; then
        ok=1
        break
      fi
      echo -n "."
      sleep 1
    done
    [ "$ok" -eq 1 ] || { echo -e "\n${RED}[LỖI] Service trên cổng $port chưa lên. Kiểm tra $LOG_DIR/*.log${NC}"; exit 1; }
  done
  echo -e " ${GREEN}HOÀN TẤT!${NC}"
}

# ------------------------------------------------------------------------------
# 5b. Khởi động các dịch vụ Python (ocr-worker & ai-service) trực tiếp qua .venv
# ------------------------------------------------------------------------------
ensure_python_venv() {
  local dir="$1"
  local name
  name="$(basename "$dir")"

  if ! command -v python3 >/dev/null 2>&1; then
    echo -e "${RED}[LỖI] Không tìm thấy python3 trên máy. Cài Python 3.12+ hoặc chạy với --lite.${NC}"
    exit 1
  fi

  if [ ! -x "$dir/.venv/bin/python" ]; then
    echo -e "  • Tạo virtualenv (Python 3.12) & cài thư viện cho ${BOLD}$name${NC} (chỉ làm lần đầu)..."
    if command -v uv >/dev/null 2>&1; then
      uv venv --python 3.12 "$dir/.venv"
      uv pip install --python "$dir/.venv/bin/python" -r "$dir/requirements.txt"
      if [ "$name" = "ai-service" ] && [ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "x86_64" ]; then
        uv pip install --python "$dir/.venv/bin/python" "transformers>=4.44,<5" "sentence-transformers>=3.0,<5" "numpy<2"
      fi
    else
      local py="python3"
      command -v python3.12 >/dev/null 2>&1 && py="python3.12"
      "$py" -m venv "$dir/.venv"
      "$dir/.venv/bin/pip" install --upgrade pip >/dev/null
      "$dir/.venv/bin/pip" install -r "$dir/requirements.txt"
      if [ "$name" = "ai-service" ] && [ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "x86_64" ]; then
        "$dir/.venv/bin/pip" install "transformers>=4.44,<5" "sentence-transformers>=3.0,<5" "numpy<2"
      fi
    fi
  fi
}

start_python_services() {
  if [ "$RUN_OCR" -eq 0 ] && [ "$RUN_AI" -eq 0 ]; then
    return 0
  fi

  echo -e "\n${BOLD}${CYAN}=== [3/4] KHỞI ĐỘNG OCR WORKER (DOCKER) & AI SERVICE (PYTHON) ===${NC}"
  local gw_secret="${GATEWAY_SHARED_SECRET:-hsu-dev-gateway-secret-2026}"
  local internal_token="${INTERNAL_TOKEN:-hsu-dev-internal-token-2026}"
  local amqp_url="amqp://${RABBITMQ_USER:-guest}:${RABBITMQ_PASSWORD:-guest}@localhost:5672/"

  if [ "$RUN_OCR" -eq 1 ]; then
    local ocr_engine="${OCR_ENGINE:-}"
    if [ -z "$ocr_engine" ]; then
      if [ -n "${GEMINI_API_KEY:-}" ]; then ocr_engine="gemini"; else ocr_engine="tesseract"; fi
    fi
    echo -e "  • Đang chạy ${BOLD}ocr-worker${NC} (Docker — engine=${GREEN}${ocr_engine}${NC})..."
    OCR_ENGINE="$ocr_engine" INTERNAL_TOKEN="$internal_token" docker compose -f "$COMPOSE_FILE" --profile ocr up -d --build ocr-worker-dev
  fi

  if [ "$RUN_AI" -eq 1 ]; then
    ensure_python_venv "$DOCS_DIR/ai-service"
    echo -e "  • Đang chạy ${BOLD}ai-service${NC} (Port 8000)..."
    (
      cd "$DOCS_DIR/ai-service"
      export PYTHONUNBUFFERED=1
      export QDRANT_URL="http://localhost:6333"
      export RABBITMQ_URL="$amqp_url"
      export DOCUMENT_SERVICE_URL="http://localhost:8085"
      export FILE_SERVICE_URL="http://localhost:8086"
      export INTERNAL_TOKEN="$internal_token"
      export GATEWAY_SHARED_SECRET="$gw_secret"
      export SESSION_STORE="memory"
      export RERANK_ENABLED="${RERANK_ENABLED:-false}"
      export GROQ_CACHE_DIR="$DOCS_DIR/ai-service/.groq_cache"
      exec "$DOCS_DIR/ai-service/.venv/bin/uvicorn" app.api:app --host 127.0.0.1 --port 8000 --http h11 > "$LOG_DIR/ai-service.log" 2>&1
    ) &
    echo "$!" >> "$PID_FILE"

    echo -n "Đang đợi ai-service lắng nghe cổng 8000"
    local ok=0
    for i in {1..90}; do
      if is_port_open 8000; then
        ok=1
        break
      fi
      echo -n "."
      sleep 1
    done
    [ "$ok" -eq 1 ] || { echo -e "\n${RED}[LỖI] ai-service trên cổng 8000 chưa lên. Kiểm tra $LOG_DIR/ai-service.log${NC}"; exit 1; }
    echo -e " ${GREEN}HOÀN TẤT!${NC}"
  fi
}

# ------------------------------------------------------------------------------
# 6. Dọn dẹp tiến trình khi dừng
# ------------------------------------------------------------------------------
cleanup() {
  trap - INT TERM EXIT
  echo -e "\n${YELLOW}→ Đang dừng các service Java & Frontend...${NC}"
  if [ -f "$PID_FILE" ]; then
    while IFS= read -r pid; do
      if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
      fi
    done < "$PID_FILE"
    rm -f "$PID_FILE"
  fi

  # Dọn dẹp triệt để các process con trên cổng dev
  for port in 8000 8080 8081 8082 8083 8084 8085 8086 9090 5173; do
    local p
    p="$(lsof -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
    if [ -n "$p" ]; then
      kill "$p" 2>/dev/null || true
    fi
  done
  pkill -f " -m app\.main" 2>/dev/null || true
  if docker info >/dev/null 2>&1; then
    docker compose -f "$COMPOSE_FILE" --profile ocr stop ocr-worker-dev >/dev/null 2>&1 || true
  fi

  echo -e "${GREEN}✓ Đã dừng toàn bộ service thành công.${NC}"
  echo -e "${CYAN}Lưu ý: Các container Database trong Docker vẫn đang chạy ngầm để lần sau bật nhanh.${NC}"
  echo -e "Muốn tắt hẳn Database Docker, hãy chạy: ${BOLD}./start-dev.sh stop${NC}\n"
}

# ------------------------------------------------------------------------------
# 7. Khởi động Frontend và gắn cờ Trap
# ------------------------------------------------------------------------------
start_frontend() {

  echo -e "\n${BOLD}${CYAN}=== [4/4] KHỞI ĐỘNG FRONTEND (REACT 19 / VITE) ===${NC}"
  echo -e "${GREEN}┌──────────────────────────────────────────────────────────────┐${NC}"
  echo -e "${GREEN}│${NC} ${BOLD}HỆ THỐNG ĐÃ SẴN SÀNG HOẠT ĐỘNG!${NC}                              ${GREEN}│${NC}"
  echo -e "${GREEN}├──────────────────────────────────────────────────────────────┤${NC}"
  echo -e "${GREEN}│${NC} • Frontend UI:       ${CYAN}http://localhost:5173${NC}                    ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • API Gateway:       ${CYAN}http://localhost:9090${NC}                    ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Auth Service:      ${CYAN}http://localhost:8081${NC} (gRPC :9091)       ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Account Service:   ${CYAN}http://localhost:8084${NC} (gRPC :9092)       ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Category Service:  ${CYAN}http://localhost:8080${NC}                    ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Department Service:${CYAN}http://localhost:8082${NC}                    ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Org Service:       ${CYAN}http://localhost:8083${NC}                    ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} • Document Service:  ${CYAN}http://localhost:8085${NC}                    ${GREEN}│${NC}"
  [ "$RUN_AI" -eq 1 ] && echo -e "${GREEN}│${NC} • File Service:      ${CYAN}http://localhost:8086${NC}                    ${GREEN}│${NC}"
  [ "$RUN_OCR" -eq 1 ] && echo -e "${GREEN}│${NC} • OCR Worker:        ${CYAN}Docker (dms-ocr-worker-dev)${NC}              ${GREEN}│${NC}"
  [ "$RUN_AI" -eq 1 ] && echo -e "${GREEN}│${NC} • AI Service:        ${CYAN}http://localhost:8000${NC} (Qdrant :6333)     ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC}                                                              ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} ${YELLOW}Tài khoản test (seed sẵn):${NC}                                   ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC}   - Admin:    ${BOLD}admin${NC}     / ${BOLD}Admin@123${NC}                         ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC}   - Manager:  ${BOLD}manager${NC}   / ${BOLD}Manager@123${NC}                       ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC}   - Employee: ${BOLD}employee1${NC} / ${BOLD}Employee@123${NC}                      ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC}                                                              ${GREEN}│${NC}"
  echo -e "${GREEN}│${NC} Nhấn ${BOLD}Ctrl+C${NC} để dừng các service an toàn bất cứ lúc nào.       ${GREEN}│${NC}"
  echo -e "${GREEN}└──────────────────────────────────────────────────────────────┘${NC}\n"

  cd "$DOCS_DIR/front-end"
  npm run dev
}

# ------------------------------------------------------------------------------
# Lệnh bổ trợ: Dừng toàn bộ (gồm cả Docker DB)
# ------------------------------------------------------------------------------
cmd_stop() {
  echo -e "${YELLOW}→ Đang dừng toàn bộ service và database...${NC}"
  cleanup
  if docker info >/dev/null 2>&1; then
    docker compose -f "$DOCS_DIR/docker-compose.yml" --profile ai stop minio minio-init qdrant >/dev/null 2>&1 || true
    docker compose -f "$DOCS_DIR/docker-compose.yml" --profile ai rm -f minio minio-init qdrant >/dev/null 2>&1 || true
    docker compose -f "$COMPOSE_FILE" --profile ocr --profile ai down
    echo -e "${GREEN}✓ Đã tắt các container Database, MinIO, Qdrant & OCR Worker trong Docker.${NC}"
  fi
}

# ------------------------------------------------------------------------------
# Lệnh bổ trợ: Kiểm tra trạng thái
# ------------------------------------------------------------------------------
cmd_status() {
  echo -e "\n${BOLD}${CYAN}=== TRẠNG THÁI HỆ THỐNG ===${NC}"
  echo -e "${BOLD}1. Database Containers (Docker):${NC}"
  if docker info >/dev/null 2>&1; then
    docker compose -f "$COMPOSE_FILE" ps
  else
    echo -e "${RED}Docker daemon chưa chạy.${NC}"
  fi

  echo -e "\n${BOLD}2. Các cổng dịch vụ đang lắng nghe:${NC}"
  local ports=(
    "5173:Frontend (Vite)"
    "9090:API Gateway"
    "8081:Auth Service (REST)"
    "9091:Auth Service (gRPC)"
    "8084:Account Service (REST)"
    "9092:Account Service (gRPC)"
    "8080:Category Service"
    "8082:Department Service"
    "8083:Organization Service"
    "8085:Document Service"
    "8086:File Service"
    "8000:AI Service (FastAPI)"
    "5433:Category DB"
    "5434:Department DB"
    "5435:Organization DB"
    "5436:Auth DB"
    "5437:Account DB"
    "5438:Document DB"
    "5439:File DB"
    "5672:RabbitMQ Broker"
    "9000:MinIO Object Storage"
    "6333:Qdrant Vector DB"
  )
  for item in "${ports[@]}"; do
    local p="${item%%:*}"
    local desc="${item#*:}"
    if is_port_open "$p"; then
      printf "  • %-26s Port %-5s: ${GREEN}ĐANG CHẠY${NC}\n" "$desc" "$p"
    else
      printf "  • %-26s Port %-5s: ${RED}ĐÃ TẮT${NC}\n" "$desc" "$p"
    fi
  done
  if [ "$(docker inspect -f '{{.State.Running}}' dms-ocr-worker-dev 2>/dev/null || true)" = "true" ]; then
    printf "  • %-26s %-10s: ${GREEN}ĐANG CHẠY${NC}\n" "OCR Worker (Docker)" "RabbitMQ"
  else
    printf "  • %-26s %-10s: ${RED}ĐÃ TẮT${NC}\n" "OCR Worker (Docker)" "RabbitMQ"
  fi
  echo ""
}

# ------------------------------------------------------------------------------
# Lệnh bổ trợ: Pre-build JAR cho tất cả service Java để khởi động siêu nhanh
# ------------------------------------------------------------------------------
cmd_build() {
  setup_java
  echo -e "\n${BOLD}${CYAN}=== BUILD PACKAGING TẤT CẢ SERVICE JAVA SANG JAR ===${NC}"
  echo -e "${CYAN}Sau khi build, các lần chạy sau chỉ mất ~2 giây và tốn cực ít RAM!${NC}\n"

  local services=(
    "$DOCS_DIR/auth-service"
    "$DOCS_DIR/account-service"
    "$DOCS_DIR/category-service"
    "$DOCS_DIR/department-service"
    "$DOCS_DIR/organization-service"
    "$DOCS_DIR/document-service"
    "$DOCS_DIR/file-service"
    "$DOCS_DIR/api-gateway"
  )

  for s in "${services[@]}"; do
    local name
    name="$(basename "$s")"
    echo -e "→ Building ${BOLD}$name${NC}..."
    (cd "$s" && chmod +x ./mvnw 2>/dev/null || true && rm -rf target/classes && ./mvnw -B -Dmaven.test.skip=true package)
    echo -e "${GREEN}✓ Hoàn tất $name${NC}\n"
  done
  echo -e "${GREEN}${BOLD}Tất cả service Java đã được đóng gói JAR thành công!${NC}"
}

# ------------------------------------------------------------------------------
# Entrypoint Router
# ------------------------------------------------------------------------------
case "${1:-start}" in
  start|--no-ai|--lite|"")
    [ "${1:-}" = "start" ] && shift || true
    for arg in "$@"; do
      case "$arg" in
        --no-ai) RUN_AI=0 ;;
        --lite)  RUN_OCR=0; RUN_AI=0 ;;
        *) echo "Cờ không hợp lệ: $arg"; exit 1 ;;
      esac
    done
    load_env
    setup_java
    check_docker
    start_databases
    start_backend
    start_python_services
    start_frontend
    ;;
  stop)
    cmd_stop
    ;;
  status)
    cmd_status
    ;;
  build)
    cmd_build
    ;;
  logs)
    target="${2:-auth}"
    if [ "$target" = "ocr-worker" ]; then
      echo -e "${CYAN}→ Đang theo dõi log container dms-ocr-worker-dev (Ctrl+C để thoát)${NC}"
      docker logs -f dms-ocr-worker-dev
      exit 0
    fi
    log_file="$LOG_DIR/${target}.log"
    if [ -f "$log_file" ]; then
      echo -e "${CYAN}→ Đang theo dõi log: $log_file (Ctrl+C để thoát)${NC}"
      tail -f "$log_file"
    else
      echo -e "${RED}Chưa tìm thấy log cho '${target}'. Danh sách log có sẵn:${NC}"
      ls -lh "$LOG_DIR"/*.log 2>/dev/null || echo "Chưa có log nào."
    fi
    ;;
  *)
    echo "Cách sử dụng: $0 [start [--no-ai|--lite]|stop|status|build|logs <service>]"
    exit 1
    ;;
esac
