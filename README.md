<div align="center">

# Document Management System (DMS)

**Hệ thống Quản lý Hồ sơ & Công văn kiến trúc Microservices tích hợp OCR bất đồng bộ và Trợ lý AI (RAG + Giọng nói)**

[![CI/CD](https://github.com/ZhugeB1ao/dms/actions/workflows/ci.yml/badge.svg)](https://github.com/ZhugeB1ao/dms/actions/workflows/ci.yml)
![Java 21](https://img.shields.io/badge/Java-21-ED8B00?logo=openjdk&logoColor=white)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.x-6DB33F?logo=springboot&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

[Tính năng](#tính-năng-chính) · [Kiến trúc](#kiến-trúc-hệ-thống) · [Dịch vụ & Cổng](#danh-sách-dịch-vụ--cổng) · [Khởi chạy nhanh](#khởi-chạy-nhanh) · [Kiểm thử & CI/CD](#kiểm-thử--cicd) · [Tài liệu](#tài-liệu-chi-tiết)

</div>

---

## Tính năng chính

| Phân hệ | Chức năng nổi bật |
| :--- | :--- |
| **Xác thực & Tài khoản** | Đăng nhập JWT + Refresh Token, phân quyền theo vai trò (`ADMIN`, `MANAGER`, `EMPLOYEE`), quản lý tài khoản, đổi/đặt lại mật khẩu, giao tiếp nội bộ qua gRPC. |
| **Danh mục & Cơ cấu tổ chức** | Quản lý danh mục dùng chung (loại văn bản, độ khẩn, độ mật, chức vụ, phương thức gửi, lĩnh vực), cây phòng ban tối đa 3 cấp và danh sách cơ quan ban hành ngoài. |
| **Vòng đời văn bản & Hồ sơ** | Tạo, sửa, xóa mềm bản thảo (`DRAFT`), theo dõi lịch sử trạng thái, trình duyệt / phê duyệt / công bố cấp số / thu hồi, và quản lý hồ sơ công việc (`dossiers`) kèm đóng hồ sơ. |
| **Công văn đến & Công văn đi** | Đăng ký công văn đến, phân công xử lý, theo dõi hạn xử lý & hộp việc cá nhân; quản lý nhiều nơi nhận công văn đi (phòng ban nội bộ / cơ quan ngoài), trạng thái gửi & ngày gửi, liên kết công văn đi trả lời nhiều công văn đến. |
| **Tệp đính kèm & OCR bất đồng bộ** | Lưu trữ tệp trên MinIO (PDF, ảnh, DOCX, XLSX) có quản lý phiên bản & presigned URL; xử lý OCR theo yêu cầu qua RabbitMQ với `ocr-worker` (OpenCV tiền xử lý + Tesseract / PaddleOCR-VL). |
| **Trợ lý AI (RAG & Giọng nói)** | Cửa sổ AI nổi trên giao diện hỗ trợ hỏi đáp tài liệu theo ngữ cảnh phân quyền (ACL-filtered Qdrant + BM25 + LLM streaming) và nhập/đọc giọng nói (STT/TTS). |
| **Vận hành & Sao lưu** | Edge Nginx hợp nhất (rate limit, reverse proxy, TLS/staging), GitHub Actions CI/CD đẩy image lên GHCR, sao lưu tự động PostgreSQL + MinIO mã hóa AES-256 lên Cloudflare R2 kèm cảnh báo Discord. |

---

## Kiến trúc hệ thống

```mermaid
flowchart LR
    Client["Browser / Client"] --> Edge["Edge Nginx\n:3000"]

    Edge -->|"/"| FE["Frontend\nReact 19 + Vite"]
    Edge -->|"/api/*"| GW["API Gateway\nSpring Boot :9090"]
    Edge -->|"Presigned URL"| MINIO["MinIO\n:9000 / :9001"]

    GW --> AUTH["auth-service\n:8081 | gRPC :9091"]
    GW --> ACC["account-service\n:8084 | gRPC :9092"]
    GW --> CAT["category-service\n:8080"]
    GW --> DEPT["department-service\n:8082"]
    GW --> ORG["organization-service\n:8083"]
    GW --> DOC["document-service\n:8085"]
    GW --> AI["ai-service (profile: ai)\nFastAPI :8000"]

    GW -. "gRPC" .-> AUTH
    AUTH <-. "gRPC" .-> ACC
    DEPT -. "gRPC" .-> ACC

    DOC --> MINIO
    DOC <--> MQ["RabbitMQ\n:5672 / :15672"]
    MQ <--> OCR["ocr-worker\nPython + OpenCV + Tesseract"]
    MQ --> AI
    AI --> QDRANT["Qdrant\n:6333"]

    AUTH --> DB1[("auth_db :5436")]
    ACC --> DB2[("account_db :5437")]
    CAT --> DB3[("category_db :5433")]
    DEPT --> DB4[("department_db :5434")]
    ORG --> DB5[("organization_db :5435")]
    DOC --> DB6[("document_db :5438")]
```

---

## Danh sách dịch vụ & Cổng

| Dịch vụ | Công nghệ | Cổng ứng dụng | Cơ sở dữ liệu / Lưu trữ |
| :--- | :--- | :--- | :--- |
| **`nginx`** | Nginx Alpine | `3000` (Edge) | Reverse proxy cho Frontend, API Gateway & MinIO |
| **`front-end`** | React 19, TypeScript, Tailwind CSS v4, Vite | `5173` *(dev)* | MSW v3 cho chế độ mock-first |
| **`api-gateway`** | Spring Cloud Gateway WebMVC | `9090` | Xác thực JWT qua gRPC tới `auth-service` |
| **`auth-service`** | Spring Boot, Spring Security, gRPC | `8081` *(gRPC `9091`)* | `auth_db` (`localhost:5436`) |
| **`account-service`** | Spring Boot, JPA, gRPC | `8084` *(gRPC `9092`)* | `account_db` (`localhost:5437`) |
| **`category-service`** | Spring Boot, Flyway | `8080` | `category_db` (`localhost:5433`) |
| **`department-service`** | Spring Boot, Flyway, gRPC client | `8082` | `department_db` (`localhost:5434`) |
| **`organization-service`** | Spring Boot, Flyway | `8083` | `organization_db` (`localhost:5435`) |
| **`document-service`** | Spring Boot, Flyway, MinIO, RabbitMQ | `8085` | `document_db` (`localhost:5438`) + MinIO (`9000`) |
| **`ocr-worker`** | Python 3.12, OpenCV, Tesseract / PaddleVL | Worker (AMQP) | RabbitMQ (`5672` / UI `15672`) |
| **`ai-service`** | Python 3.12, FastAPI, Qdrant, Groq/Gemini | `8000` *(profile `ai`)* | Qdrant (`6333`) + RabbitMQ |

---

## Khởi chạy nhanh

### Yêu cầu môi trường
- **OpenJDK 21** (Maven Wrapper `./mvnw` đã tích hợp sẵn)
- **Node.js 22+** & **npm**
- **Docker Desktop** (PostgreSQL 16, RabbitMQ, MinIO, và tùy chọn full stack)
- **Python 3.12** *(nếu chạy trực tiếp `ocr-worker` hoặc `ai-service` ngoài Docker)*

### Cách 1: Chạy môi trường Dev cục bộ (DB/Infra/OCR qua Docker, 7 Java + AI + FE chạy native — khuyên dùng)

```bash
./start-dev.sh                # Chạy FULL: Docker (DB/MinIO/RabbitMQ/Qdrant/OCR) + 7 Java + AI + Frontend Vite
./start-dev.sh --no-ai        # Bỏ ai-service & Qdrant (không cần cài Python, vẫn có OCR)
./start-dev.sh --lite         # Chỉ chạy 7 Java + Frontend Vite (bỏ cả OCR & AI)
./start-dev.sh build          # Build sẵn JAR cho 7 service Java để lần sau bật nhanh
./start-dev.sh status         # Kiểm tra trạng thái DB, các cổng & ocr-worker
./start-dev.sh logs document  # Xem log service (auth, account, category, department, organization, document, gateway, ocr-worker, ai-service)
./start-dev.sh stop           # Dừng toàn bộ service và tắt Docker containers
```

### Cách 2: Chạy toàn bộ hệ thống bằng Docker Compose

```bash
cp .env.example .env
docker compose up --build                  # Core stack (Edge Nginx tại http://localhost:3000)
docker compose --profile ai up --build     # Bao gồm thêm Qdrant và ai-service
```

### Cách 3: Chạy độc lập Frontend ở chế độ Mock (MSW)

Phù hợp để kiểm thử nhanh UI/UX mà không cần khởi chạy Backend hay Database:

```bash
cd front-end
npm ci
VITE_ENABLE_MOCKS=true npm run dev
```

Tài khoản mẫu trong chế độ MSW (mật khẩu chung `Demo12345!`): `admin`, `manager`, `employee`, `other`.

---

## Kiểm thử & CI/CD

Mọi Pull Request và commit lên `main` đều được kiểm tra tự động qua [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Phạm vi | Lệnh kiểm tra cục bộ |
| :--- | :--- |
| **Frontend** (ESLint 0 warning, Prettier, Vitest, TypeScript, Vite build) | `cd front-end && npm run check` |
| **Java Microservices** (Checkstyle, Unit/Integration tests, Package) | `cd <service> && ./mvnw -B checkstyle:check -Dcheckstyle.config.location=../config/checkstyle/checkstyle.xml && ./mvnw -B test` |
| **OCR Worker** | `cd ocr-worker && PYTHONPATH=. pytest -v` |
| **AI Service** | `cd ai-service && PYTHONPATH=. pytest -v -m "not integration and not live"` |

Sau khi toàn bộ job kiểm thử đạt, workflow tự động build và đẩy 11 Docker image lên GitHub Container Registry (`ghcr.io`).

---

## Cấu trúc thư mục

```text
.
├── api-gateway/           # Spring Cloud Gateway định tuyến & xác thực JWT
├── auth-service/          # Xác thực, phát hành JWT/Refresh Token (REST + gRPC)
├── account-service/       # Quản lý người dùng & vai trò (REST + gRPC)
├── category-service/      # Danh mục hệ thống (loại VB, độ khẩn, độ mật, phương thức gửi...)
├── department-service/    # Cây phòng ban nội bộ
├── organization-service/  # Cơ quan ban hành & đối tác ngoài
├── document-service/      # Văn bản, hồ sơ (dossiers), tệp đính kèm & hàng đợi OCR
├── ocr-worker/            # Worker Python tiền xử lý ảnh OpenCV & trích xuất OCR
├── ai-service/            # Dịch vụ RAG có lọc ACL & nhận diện/tổng hợp giọng nói
├── front-end/             # Ứng dụng web React 19 + TypeScript + Tailwind CSS v4
├── nginx/                 # Cấu hình Edge Nginx reverse proxy & rate limit
├── config/                # Quy tắc Checkstyle dùng chung cho các dịch vụ Java
├── deploy/staging/        # Triển khai staging, pull-based CD & sao lưu R2
├── scripts/               # Script khởi tạo database dùng chung
├── docker-compose.yml     # Full-stack Docker Compose (kèm profile ai)
├── docker-compose.db.yml  # Stack PostgreSQL 16 + RabbitMQ cho dev cục bộ
└── start-dev.sh           # Script khởi chạy nhanh môi trường phát triển
```

---

## Tài liệu chi tiết

| Tài liệu | Nội dung |
| :--- | :--- |
| [HOW_TO_RUN.md](./HOW_TO_RUN.md) / [HUONG_DAN_CHAY_DEV.md](./HUONG_DAN_CHAY_DEV.md) | Hướng dẫn khởi chạy dev cục bộ bằng `start-dev.sh` |
| [HUONG_DAN_DB_CHUNG.md](./HUONG_DAN_DB_CHUNG.md) | Cấu hình và kết nối các database PostgreSQL dùng chung |
| [HUONG_DAN_DOCKER_CI.md](./HUONG_DAN_DOCKER_CI.md) | Hướng dẫn Docker Compose và quy trình CI/CD |
| [deploy/staging/README.md](./deploy/staging/README.md) | Triển khai môi trường staging với pull-based CD |
| [deploy/staging/BACKUP-RESTORE.md](./deploy/staging/BACKUP-RESTORE.md) | Sao lưu hằng ngày PostgreSQL + MinIO lên Cloudflare R2 & diễn tập khôi phục |
| [front-end/docs/api/documents-contract.md](./front-end/docs/api/documents-contract.md) | Hợp đồng API mock-first của phân hệ Văn bản (FE-3, FE-4, FE-5, FS-5) |
| [document-service/openapi.yaml](./document-service/openapi.yaml) | Đặc tả OpenAPI của `document-service` |
| [account-service/openapi.yaml](./account-service/openapi.yaml) | Đặc tả OpenAPI của `account-service` |

---

## Quy ước phát triển

- **Đặt tên nhánh:** `feature/<tên-tính-năng>`, `fix/<tên-lỗi>`, `refactor/<phạm-vi>`.
- **Commit message:** Tuân thủ [Conventional Commits](https://www.conventionalcommits.org/) (`feat(...)`, `fix(...)`, `docs(...)`, `test(...)`, `chore(...)`).

## Thành phần tùy chọn (Docker Compose profile)
`file-service/` (kho tệp, chỉ ADMIN, port 8086) chạy với profile `ai`; `--profile logs` bật Loki + Grafana, `--profile tools` bật pgAdmin.
File upload vào `file-service` được `ocr-worker` OCR (PDF, ảnh, DOCX, TXT), rồi đưa vào trợ lý AI; chỉ ADMIN hỏi ra được nội dung các file này.

