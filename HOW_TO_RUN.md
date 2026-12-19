# Hướng Dẫn Khởi Chạy Môi Trường Phát Triển Cục Bộ (Dev Environment)

Tài liệu này hướng dẫn cách khởi chạy **toàn bộ dự án** bằng **1 lệnh duy nhất** thông qua script `start-dev.sh` — **chỉ chạy Databases, hạ tầng lưu trữ và `ocr-worker` (đã cài sẵn Tesseract + tiếng Việt) qua Docker**, còn toàn bộ 7 Java microservices, `ai-service` và Frontend Vite chạy trực tiếp trên máy cục bộ.

---

## 1. Tổng Quan Kiến Trúc Khi Chạy Dev

- **Chạy trực tiếp trên Host (không đóng gói Docker):**
  - **Các dịch vụ Java (OpenJDK 21):** `auth-service`, `account-service`, `category-service`, `department-service`, `organization-service`, `document-service`, `api-gateway`, kèm `file-service` `:8086` khi chạy đầy đủ (bỏ qua khi `--no-ai` / `--lite`; giới hạn RAM `-Xmx256m -Xms64m`).
  - **1 dịch vụ Python (`ai-service`):** FastAPI `:8000` (tự tạo `.venv` Python 3.12 ở lần chạy đầu).
  - **Frontend (Node.js / Vite):** React 19 + TypeScript trên cổng `:5173`.
- **Chạy trên Docker (DB, Infra & OCR Worker):**
  - 6 container PostgreSQL 16 Alpine (`5433`–`5438`), RabbitMQ (`5672`, UI `15672`), **`ocr-worker`** (`dms-ocr-worker-dev`, có sẵn Tesseract + `vie`/`eng` nên cả team Windows/macOS/Linux không cần cài Tesseract thủ công), và `file-postgres` PG 17 (`5439`, profile `ai`) từ `docker-compose.db.yml`.
  - MinIO (`9000`, console `9001`), `minio-init`, và Qdrant (`6333`) từ `docker-compose.yml`.
- **Chế độ nhẹ máy tùy chọn:** dùng `--no-ai` (bỏ `ai-service` & `qdrant`) hoặc `--lite` (chỉ chạy 7 Java + Frontend, bỏ cả `ocr-worker` & `ai-service`).

```mermaid
flowchart TD
    subgraph Host ["Máy Cục Bộ (Host OS - Không qua Docker)"]
        FE["Frontend (React 19 / Vite)\n:5173"]
        GW["API Gateway\n:9090"]
        AUTH["Auth Service\n:8081 | gRPC :9091"]
        ACC["Account Service\n:8084 | gRPC :9092"]
        CAT["Category Service\n:8080"]
        DEPT["Department Service\n:8082"]
        ORG["Organization Service\n:8083"]
        DOC["Document Service\n:8085"]
        AI["AI Service (FastAPI .venv)\n:8000"]
    end

    subgraph Docker ["Docker (DB, Infra & OCR Worker)"]
        DB_AUTH["auth_db :5436"]
        DB_ACC["account_db :5437"]
        DB_CAT["category_db :5433"]
        DB_DEPT["department_db :5434"]
        DB_ORG["organization_db :5435"]
        DB_DOC["document_db :5438"]
        MQ["RabbitMQ :5672 / :15672"]
        MINIO["MinIO :9000 / :9001"]
        QDRANT["Qdrant :6333"]
        OCR["OCR Worker (Tesseract vie/eng)"]
    end

    FE -->|"/api/*"| GW
    GW --> AUTH & ACC & CAT & DEPT & ORG & DOC & AI
    GW -->|gRPC :9091| AUTH
    AUTH <-->|gRPC :9091/:9092| ACC
    DEPT -->|gRPC :9092| ACC
    AUTH --> DB_AUTH
    ACC --> DB_ACC
    CAT --> DB_CAT
    DEPT --> DB_DEPT
    ORG --> DB_ORG
    DOC --> DB_DOC & MINIO & MQ
    OCR --> MQ & DOC
    AI --> QDRANT & MQ & DOC
```

---

## 2. Bảng Phân Bổ Cổng & Cơ Sở Dữ Liệu

| Phân hệ | Cổng Service (Host) | Cổng DB / Infra (Docker) | Tên DB / Ghi chú | Tài khoản mặc định |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend (Vite)** | `http://localhost:5173` | — | Proxy `/api/*` → `:9090` | — |
| **API Gateway** | `http://localhost:9090` | — | Entrypoint API | — |
| **Auth Service** | `http://localhost:8081` *(gRPC :9091)* | `localhost:5436` | `auth_db` | `postgres` / `Bao1234567890@` |
| **Account Service** | `http://localhost:8084` *(gRPC :9092)* | `localhost:5437` | `account_db` | `postgres` / `postgres` |
| **Category Service** | `http://localhost:8080` | `localhost:5433` | `category_db` | `postgres` / `postgres` |
| **Department Service** | `http://localhost:8082` | `localhost:5434` | `department_db` | `postgres` / `postgres` |
| **Organization Service** | `http://localhost:8083` | `localhost:5435` | `organization_db` | `postgres` / `postgres` |
| **Document Service** | `http://localhost:8085` | `localhost:5438` | `document_db` + MinIO `:9000` | `postgres` / `postgres` |
| **File Service** | `http://localhost:8086` *(bỏ khi `--no-ai`/`--lite`)* | `localhost:5439` | `file_service` (PG 17) + MinIO `:9000` | `postgres` / `postgres` |
| **OCR Worker** | Worker (không mở cổng) | `localhost:5672` | RabbitMQ *(UI `:15672`)* | `guest` / `guest` |
| **AI Service** | `http://localhost:8000` | `localhost:6333` | Qdrant *(bỏ khi `--no-ai`)* | — |
| **MinIO** | — | `localhost:9000` *(UI `:9001`)* | Bucket `attachments` | `minioadmin` / `minioadmin` |

---

## 3. Yêu Cầu Môi Trường (Prerequisites)

1. **Java Runtime:** OpenJDK 21 (Temurin, Microsoft, hoặc Oracle JDK 21). Script tự nhận diện qua `/usr/libexec/java_home -v 21` trên macOS.
2. **Node.js & npm:** Node.js v22+ (hoặc v20+).
3. **Docker Desktop:** Đang chạy để khởi động PostgreSQL, RabbitMQ, MinIO và Qdrant *(script sẽ tự mở Docker Desktop trên macOS nếu chưa chạy)*.
4. **Python 3.12+** *(chỉ cần cho `ai-service`; bỏ qua hoàn toàn nếu chạy `--no-ai` hoặc `--lite`)*:
   - Script tự tạo `.venv` (ưu tiên `uv venv --python 3.12`) và cài `requirements.txt` ở lần chạy đầu.
   - Không cần cài Tesseract trên máy vì `ocr-worker` chạy sẵn trong Docker (`dms-ocr-worker-dev`) với `tesseract-ocr` + tiếng Việt.
5. **Biến môi trường AI (tùy chọn):** Nếu dùng tính năng hỏi đáp AI / giọng nói, tạo file `.env` tại gốc repo (không commit; xem mục 4 trong `.env.example`) với `GROQ_API_KEY`, `GROQ_QWEN_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `ELEVENLABS_API_KEY`. Script tự nạp `.env` khi khởi chạy.

---

## 4. Các Lệnh Sử Dụng Chính

Chạy tại thư mục gốc repo:

### 4.1. Khởi chạy hệ thống
```bash
./start-dev.sh             # Chạy FULL toàn bộ dự án (DB/Infra Docker, toàn bộ service chạy native)
./start-dev.sh --no-ai     # Chạy nhẹ hơn: bỏ ai-service & Qdrant (vẫn có 7 Java + OCR + FE)
./start-dev.sh --lite      # Chạy siêu nhẹ: bỏ cả ocr-worker & ai-service (chỉ 7 Java + FE)
```

**Quy trình script tự động xử lý:**
1. Nạp `.env` (nếu có), kiểm tra Java 21 và Docker Desktop.
2. Khởi động 6 PostgreSQL + RabbitMQ (`docker-compose.db.yml`), MinIO + `minio-init`, và Qdrant (`--profile ai`).
3. Khởi động 7 dịch vụ Java (ưu tiên dùng file `.jar` nếu đã build, ngược lại dùng `./mvnw spring-boot:run`) và đợi các cổng sẵn sàng.
4. Tự tạo `.venv` (nếu chưa có) và chạy `ocr-worker`, `ai-service` (đợi cổng `8000`).
5. Khởi chạy Frontend Vite (`npm run dev`) ở foreground tại `http://localhost:5173`.

> [!NOTE]
> **Cách dừng nhanh:** Nhấn `Ctrl+C` ở terminal đang chạy. Toàn bộ tiến trình Java, Python (`ocr-worker`, `ai-service`) và Frontend sẽ dừng an toàn; các container DB/Infra trong Docker được giữ nguyên để lần sau bật nhanh hơn.

### 4.2. Dừng toàn bộ (gồm cả Docker DB/MinIO/Qdrant)
```bash
./start-dev.sh stop
```

### 4.3. Kiểm tra trạng thái toàn hệ thống
```bash
./start-dev.sh status
```

### 4.4. Xem log chi tiết từng service
Log được lưu tại `.logs/<service>.log`:
```bash
./start-dev.sh logs auth
./start-dev.sh logs account
./start-dev.sh logs category
./start-dev.sh logs department
./start-dev.sh logs organization
./start-dev.sh logs document
./start-dev.sh logs gateway
./start-dev.sh logs ocr-worker
./start-dev.sh logs ai-service
```

### 4.5. Đóng gói JAR để khởi động nhanh (khi có sửa code Java)
```bash
./start-dev.sh build
```
Sau khi build `.jar`, các lần chạy `./start-dev.sh` tiếp theo sẽ chạy trực tiếp `java -jar` (nhanh hơn và tốn ít RAM hơn Maven).

---

## 5. Tài Khoản Đăng Nhập Mẫu

`account-service` tự seed sẵn tài khoản mẫu (`APP_SEED_ENABLED=true`):

| Vai trò (Role) | Username | Password | Quyền hạn |
| :--- | :--- | :--- | :--- |
| **Quản trị viên (ADMIN)** | `admin` | `Admin@123` | Toàn quyền quản trị tài khoản, danh mục, phòng ban, cơ quan |
| **Trưởng phòng (MANAGER)** | `manager` | `Manager@123` | Quản lý theo phạm vi phòng ban |
| **Chuyên viên (EMPLOYEE)** | `employee1` | `Employee@123` | Tra cứu và lập văn bản |

---

## 6. Xử Lý Sự Cố Thường Gặp (Troubleshooting)

1. **Cổng bị chiếm (`Port already in use`):**
   - Chạy `./start-dev.sh stop` để dọn toàn bộ tiến trình đang chiếm các cổng `8000`, `8080`–`8085`, `9090`, `5173` và `ocr-worker`.
   - Lưu ý: không chạy đồng thời `docker compose up` và `./start-dev.sh` vì dùng chung cổng.
2. **Không kết nối được Database / RabbitMQ / MinIO / Qdrant:**
   - Chạy `./start-dev.sh status` để xem container nào chưa lên.
   - Xem log DB: `docker compose -f docker-compose.db.yml logs`.
3. **Lỗi OCR hoặc `ai-service` khởi động chậm:**
   - Kiểm tra `./start-dev.sh logs ocr-worker` hoặc `./start-dev.sh logs ai-service`.
   - Lần đầu chạy `ai-service` cần tải model embedding nên có thể mất vài chục giây; nếu không cần AI khi dev chức năng khác, chạy `./start-dev.sh --no-ai`.
4. **Frontend báo lỗi mạng / 502 / 503:**
   - Kiểm tra `./start-dev.sh logs gateway` và đảm bảo service tương ứng đang `ĐANG CHẠY` trong `./start-dev.sh status`.
