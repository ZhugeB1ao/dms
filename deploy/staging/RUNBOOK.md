# Runbook: môi trường demo DMS

Dành cho người trực môi trường demo. Lệnh chạy trên MacBook staging, trong Terminal.

## 1. Sơ đồ

| Thành phần | Chạy ở đâu |
|---|---|
| FE `https://dangquocviet.io.vn` | Cloudflare Workers (worker `front-end`) |
| API `https://api.dangquocviet.io.vn` | Cloudflare Tunnel `dms-group-8` → `localhost:8888` (nginx) → các service trong Docker (project `dms-staging`) |
| Tự cập nhật BE | launchd `vn.dangquocviet.dms-staging-deploy`, 5 phút một lần: `~/staging/tools/staging-deploy.sh` |
| Theo dõi container | launchd `vn.dangquocviet.dms-health-watch`, 2 phút một lần |
| Sao lưu | launchd `com.dms.staging-backup`, 12:30 hằng ngày |

Thư mục quan trọng: repo `~/staging/dms`, trạng thái CD `~/staging/state/`, log `~/staging/logs/`.

## 2. Trước buổi demo (kiểm tra 5 phút)

1. Mac đã cắm sạc và **không ngủ**: chạy `caffeinate -dims` trong một cửa sổ Terminal và để mở.
2. **Docker Desktop đang chạy.** Docker hiện không tự mở khi khởi động máy (nên bật: Settings → General → Start Docker Desktop when you sign in).
3. `curl https://api.dangquocviet.io.vn/health` trả `"status":"UP"`.
4. `docker ps` — các container `dms-staging-*` hiện `healthy` (riêng ocr-worker không có healthcheck).
5. Đăng nhập thử trên web bằng `admin`, `manager`, `demo_hsu`.

## 3. Khởi động và dừng

Dùng lệnh `docker` trực tiếp, không phụ thuộc vào file compose đang checkout.

```bash
# Xem trạng thái
docker ps -a --filter label=com.docker.compose.project=dms-staging

# Dừng (dữ liệu giữ nguyên)
docker stop $(docker ps -q --filter label=com.docker.compose.project=dms-staging)

# Khởi động lại toàn bộ
docker start $(docker ps -aq --filter label=com.docker.compose.project=dms-staging)

# Khởi động lại một service
docker restart dms-staging-category-service-1
```

Chờ 1–2 phút cho các service Java khởi động. **Không bao giờ** chạy `docker compose down -v`: lệnh này xóa toàn bộ dữ liệu.

## 4. Xem log

```bash
docker logs -f --tail 100 dms-staging-api-gateway-1   # đổi tên service khi cần
tail -30 ~/staging/logs/deploy.log                    # tự cập nhật
tail -20 ~/staging/logs/health-watch.log              # sự cố container
tail -20 ~/staging/dms/deploy/staging/logs/backup.log # sao lưu
```

Mỗi container giữ tối đa 3 file log, mỗi file 10 MB.

## 5. Quay lại bản trước (rollback) và ghim bản demo

Mỗi bản trên main có image tag `sha-<7 ký tự commit>`. **File compose phải cùng commit với image**, vì bản mới có thể thêm service hoặc biến bắt buộc.

Chỉ quay được về bản có image arm64: từ `sha-8ec3e2b` trở đi (`8ec3e2b`, `bbc01a2`, `ba9f524` đã kiểm tra).

```bash
cat ~/staging/state/current-tag          # bản đang chạy
cd ~/staging/dms
git checkout --detach ba9f524            # commit muốn chạy
echo sha-ba9f524 > ~/staging/state/pin   # ghim, CD không tự lên bản mới
bash ~/staging/tools/staging-deploy.sh
tail -20 ~/staging/logs/deploy.log
```

Script sao lưu DB trước khi đổi bản, kiểm tra sức khỏe, và tự quay về nếu hỏng. Nếu bản đích trùng bản đang chạy, script chỉ ghim, không làm gì thêm.

Bỏ ghim, quay lại tự cập nhật:

```bash
rm ~/staging/state/pin
cd ~/staging/dms && git checkout main
```

Lưu ý: rollback chỉ đổi code, **không đổi lại cấu trúc DB**. Nếu bản cũ không khởi động được vì DB đã nâng cấp, khôi phục dữ liệu theo mục 6.

## 6. Sao lưu và khôi phục

```bash
cd ~/staging/dms/deploy/staging
bash backup/backup.sh                          # sao lưu ngay (mã hóa, đẩy lên R2)
bash backup/restore.sh --from-r2 latest        # THỬ khôi phục, an toàn, không đụng demo
```

Khôi phục thật (ghi đè dữ liệu demo), sẽ hỏi xác nhận:

```bash
docker stop $(docker ps --format '{{.Names}}' | grep -E 'dms-staging-.*(service|gateway|ocr-worker)')
bash backup/restore.sh --from-r2 latest --into-staging
docker start $(docker ps -aq --filter label=com.docker.compose.project=dms-staging)
```

Kết quả thử gần nhất (15/12/2026, bản `dms-backup-2026-12-15_0541` tải từ R2): **20 bảng, 284 hàng, khớp 100%, mất 34 giây**. MinIO lúc đó chưa có tệp nào. Chi tiết: `BACKUP-RESTORE.md`.

File `backup/.backup.env` giữ passphrase giải mã. **Mất passphrase là mất khả năng khôi phục**, nên lưu thêm một bản ở nơi an toàn ngoài máy này.

## 7. Dữ liệu demo

Môi trường demo có: 8 văn bản tiêu đề bắt đầu bằng `[DEMO]` (dự thảo, chờ ban hành, đã ban hành; một công văn đi đã gửi; công văn đến mới, đã giao, đang xử lý, hoàn thành) và người dùng đủ 3 vai trò.

- Dự thảo chỉ chủ sở hữu (`demo_hsu`) thấy. Công văn đến được giao cho `demo_hsu`.
- Trang OCR trống vì chưa có file đính kèm; nếu kịch bản cần OCR, tải lên trước một file PDF hoặc ảnh scan.
- Bản sao lưu chứa đúng bộ dữ liệu này: `dms-backup-2026-12-15_0541`. Nếu dữ liệu bị xóa hoặc bị xử lý mất, khôi phục bản đó theo mục 6 (thay `--from-r2 latest` bằng `--from-r2 dms-backup-2026-12-15_0541.tar.gz.enc`). Khôi phục thật sẽ **ghi đè** mọi thay đổi sau thời điểm đó.
- Sao lưu chỉ giữ 7 bản gần nhất. Nên chép bản trên ra chỗ khác trước khi nó bị xoay vòng.

## 8. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Web mở được nhưng mọi thao tác lỗi | Mac ngủ, Docker tắt, hoặc tunnel đứt | Mục 2. Kiểm tra `pgrep -lf cloudflared` |
| Lỗi CORS | Tên miền FE không có trong `GATEWAY_CORS_ORIGINS` (`.env.staging`) | Thêm tên miền, tạo lại api-gateway |
| `ERR_NAME_NOT_RESOLVED` chỉ ở một máy | DNS của router còn nhớ kết quả cũ | Đổi DNS sang `1.1.1.1`, xóa cache DNS |
| API trả 400/404 ở màn hình mới | FE mới hơn BE | So `current-tag` với main; xem `deploy.log` |
| Service `unhealthy` | Khởi động chậm, hết bộ nhớ, lỗi DB | `docker logs` service đó, rồi `docker restart` |
| Log CD: "Sao luu DB that bai, HUY deploy" kèm "required variable ... is missing" | Bản mới trên main cần biến mới trong `.env.staging` | Hệ thống đang chạy không bị ảnh hưởng. Làm theo mục "Cập nhật staging đã chạy từ trước" trong `README.md`, hoặc ghim bản hiện tại (mục 5) |
| Đăng nhập báo phải đổi mật khẩu | Tài khoản bị đặt lại mật khẩu (ví dụ `employee1`) | Đổi mật khẩu trên web, hoặc dùng `demo_hsu` |
| CI đỏ ở bước tải Maven | Lỗi mạng tới Maven Central | Re-run failed jobs |

## 9. Đã kiểm chứng và chưa

Đã chạy thử ngày 15/12: xem trạng thái, xem log, restart một service, sao lưu, thử khôi phục từ R2, kiểm thử tải, dựng file compose của `ba9f524`.

**Chưa tập dượt:** dừng và khởi động lại toàn bộ, rollback thật sang bản cũ, khôi phục thật vào môi trường demo (`--into-staging`).
