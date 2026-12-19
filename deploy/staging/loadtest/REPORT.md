# Báo cáo kiểm thử tải DMS staging (DO-6)

Gửi: nhóm BE. Ngày chạy: 15/12/2026, khoảng 05:34–05:42.

## Kết luận

Với **50 người dùng đồng thời** trên các API đọc chính, hệ thống đạt tất cả ngưỡng: **0% lỗi**, p95 **22 ms**, không container nào khởi động lại hay bị hết bộ nhớ.

Phạm vi còn hẹp (xem "Giới hạn"): chỉ đọc, dữ liệu rất ít. Chưa kết luận được cho thao tác ghi hay khi dữ liệu lớn.

## Cách đo

| | |
|---|---|
| Công cụ | k6 2.4.0, kịch bản `dms-load.js` |
| Phiên bản BE | `sha-ba9f524` (image arm64 do CI build) |
| Máy | MacBook Apple chip 10 nhân, 16 GB; Docker được cấp 6 CPU, ~7,7 GB. k6 chạy cùng máy |
| Đường đi | `http://127.0.0.1:8888` (nginx), **không qua Cloudflare** |
| Tải | Tăng dần 10 → 25 → 50 người dùng, giữ 50 người trong 2 phút 30 |
| Hành vi | Đăng nhập (3 role), danh sách, chi tiết, lọc, tìm kiếm, công văn đến, danh mục; nghỉ 1–3 giây giữa các thao tác |
| IP | Mỗi người dùng ảo một IP (`CF-Connecting-IP`), giới hạn tần suất của nginx giữ nguyên |
| Dữ liệu | 8 văn bản demo |

## Kết quả

| Chỉ số | Giá trị |
|---|---|
| Tổng request | 11.984 (trung bình 26,4/giây, tính cả giai đoạn tăng dần) |
| Lỗi HTTP / lỗi nghiệp vụ | 0% / 0% |
| Thời gian phản hồi | trung bình 9 ms, trung vị 6 ms, p95 22 ms, p99 70 ms, tối đa 335 ms |

| API | p95 | Ngưỡng |
|---|---|---|
| Đăng nhập | 106 ms | < 1500 ms |
| Tìm kiếm văn bản | 24 ms | < 1500 ms |
| Danh mục | 23 ms | < 500 ms |
| Danh sách văn bản | 21 ms | < 1000 ms |
| Lọc theo trạng thái | 21 ms | < 1000 ms |
| Chi tiết văn bản | 20 ms | < 800 ms |
| Công văn đến của tôi | 19 ms | < 1000 ms |
| Phòng ban | 14 ms | < 500 ms |
| Tổ chức | 13 ms | < 500 ms |

## Tài nguyên (giá trị đỉnh, lấy mẫu 15 giây)

| Container | CPU | RAM |
|---|---|---|
| rabbitmq | 65% | 181 MiB |
| api-gateway | 26% | 268 MiB |
| document-service | 25% | 590 MiB |
| account-service | 21% | 472 MiB |
| auth-service | 20% | 493 MiB |
| postgres | 5% | 161 MiB |

## Đề nghị cho BE

1. **document-service dùng 590 MiB trên giới hạn 768 MiB** (khoảng 77%) dù dữ liệu rất ít. Nên theo dõi khi có nhiều file đính kèm và OCR.
2. **Đăng nhập chậm nhất** (p95 106 ms). Đây là mức bình thường do băm mật khẩu, nhưng là API cần chú ý nếu nhiều người đăng nhập cùng lúc.
3. rabbitmq đạt đỉnh 65% CPU dù bài đo gần như chỉ đọc. Có thể do lệnh healthcheck (`rabbitmq-diagnostics`), chưa xác minh.

## Giới hạn

- Chỉ đo thao tác đọc và đăng nhập. Chưa đo tạo, duyệt, tải file, OCR.
- 8 văn bản và 0 file đính kèm, nên truy vấn nhẹ hơn thực tế nhiều.
- Không tính độ trễ mạng và Cloudflare, người dùng thật sẽ thấy chậm hơn.
- k6 chạy cùng máy với server.

## Chạy lại

```bash
cd <thư mục repo>
export DEMO_ADMIN_PASSWORD=... DEMO_MANAGER_PASSWORD=... DEMO_EMPLOYEE_PASSWORD=...
k6 run deploy/staging/loadtest/dms-load.js
```
