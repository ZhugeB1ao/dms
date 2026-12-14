# FE-6 · Tìm kiếm, trang chủ và hoàn thiện giao diện

> Cập nhật ngày 14/12/2026 theo `main` tại `00c2dd0`. Khi triển khai, dùng `executing-plans` và đánh dấu từng việc sau khi kiểm chứng.

**Goal** — Người dùng tìm và mở được văn bản theo quyền từ header hoặc trang nâng cao. Trang chủ cho thấy số liệu chính theo vai trò. Mọi màn hình có phản hồi phù hợp khi tải, rỗng hoặc lỗi.

**Architecture** — Header chuyển từ khóa đến `/search`. Trang này dùng lại `documentsApi.list()` và `GET /api/documents` đã hỗ trợ `keyword`, kể cả nội dung OCR từ FS-6. Trang `/dashboard` lấy số liệu từ các danh sách hiện có và dẫn đến đúng nơi xử lý.

**Tech Stack** — React, TypeScript, React Router, `useFetch`, Tailwind, MSW, Vitest, Testing Library và Playwright của dự án.

**Spec** — Thẻ FE-6 của Huy Trần Gia. Mục C giữ đủ 7 tiêu chí trên thẻ. Lịch gốc bắt đầu 03/12, xong mock 04/12, nối API thật từ 07/12, hạn 18:00 ngày 09/12. Phụ thuộc ghi trên thẻ là BE-6 (API tìm kiếm). Các mốc này là lịch dự kiến.

## Global Constraints

- Giữ bố cục, nhãn tiếng Anh, quyền truy cập và các luồng nghiệp vụ hiện có. Dùng thư viện sẵn có. Đường dẫn mã FE bên dưới tính từ `front-end/src/`.
- Khi thay đổi hành vi, viết test trước, chạy để xác nhận thất bại, sửa tối thiểu rồi chạy lại. Dùng MSW cho dữ liệu mẫu và truyền `signal` từ `useFetch` tới API.
- Trước khi sửa symbol, kiểm tra GitNexus upstream trên nhánh đang làm. Với `UNKNOWN`, xác minh thêm nơi gọi trong mã. Báo trước nếu mức rủi ro là `HIGH` hoặc `CRITICAL`.

## A. Làm ngay với mock

### A1. Mở rộng danh sách văn bản

- [x] Trong `mocks/documentHandlers.test.ts`, tạo hơn 10 kết quả thuộc cả ba hướng, một dòng ngoài quyền và một dòng chỉ khớp OCR. Kiểm tra tổng, thứ tự và trang thứ hai.
- [x] Trong `features/documents/types.ts`, cho phép `DocumentQuery` bỏ `direction` khi tìm tất cả. Thêm lựa chọn mới nhất và cũ nhất cho mock. Giữ `keyword`, `page` từ 0 và `size` 10/20/50 như danh sách hiện tại.
- [x] Sửa `mocks/documentHandlers.ts` để xử lý tìm kiếm thiếu hướng thay vì chuyển tiếp yêu cầu. Giữ kiểm tra quyền và lọc hiện có. Chỉ lọc hướng khi được chọn. Sắp xếp toàn bộ kết quả trước khi phân trang, dùng ID để phân định khi trùng thời điểm.
- [x] Chạy `npm test -- documentHandlers DocumentsPage DocumentsRegression OcrPage`. Xác nhận từng tab đến, đi, nội bộ vẫn lọc đúng và OCR vẫn dùng đường dẫn riêng.

### A2. Tìm nhanh và tìm nâng cao

- [x] Thêm ca kiểm thử trong `app/App.test.tsx`, `DocumentSearchPage.test.tsx` và `DocumentDetailPage.test.tsx` cho Enter, lọc, đổi trang, tô sáng, mở chi tiết và quay về.
- [x] Sửa `layouts/AppLayout/Header.tsx` cho người đã đăng nhập. Dùng `SearchIcon`, `Button` và `URLSearchParams`. Enter hoặc nút tìm gửi từ khóa đã trim đến `/search?keyword=…`. Bỏ qua chuỗi trắng. Liên kết Advanced search mở `/search` để tìm chỉ bằng bộ lọc.
- [x] Khai báo `/search` trong `app/router/access.ts` và `app/router/AppRouter.tsx` qua `Guard` cho cả ba vai trò. Ẩn mục này trong sidebar vì header đã có lối vào.
- [x] Tạo `features/documents/pages/DocumentSearchPage.tsx`. Dùng `useSearchParams`, `useFetch`, `documentsApi.list()`, `CrudToolbar`, `Select` và `CrudPagination`. Lọc theo hướng, trạng thái, loại và phòng. Đổi từ khóa, bộ lọc, thứ tự hoặc cỡ trang thì về trang đầu.
- [x] Dùng bảng chỉ đọc với `DocumentStatusBadge`. Tô phần khớp trong trích yếu, số văn bản hoặc đoạn OCR có sẵn bằng `<mark>` của React. Mở `/documents/:id` và giữ truy vấn khi quay về theo cách My tasks đang dùng trong `DocumentDetailPage.tsx`.
- [x] Chạy `npm test -- App DocumentSearchPage DocumentDetailPage DocumentsPage`. Kiểm tra thêm nút quay về từ My tasks và Pending approvals.

### A3. Trang chủ theo vai trò

- [x] Viết `DashboardPage.test.tsx` cạnh trang mới. Kiểm tra số liệu, đường dẫn từng vai trò và trường hợp Manager chưa có phòng.
- [x] Tạo `features/dashboard/pages/DashboardPage.tsx`, gắn vào `/dashboard` trong `AppRouter.tsx`. Dùng `useAuth` và quyền hiện có. Mỗi thẻ mở danh sách cùng điều kiện đếm. Với dữ liệu phân trang, lấy tổng từ `totalElements`.

| Vai trò | Số liệu và nguồn | Nơi mở |
| --- | --- | --- |
| Employee | `incomingDocumentsApi.listMyTasks()` theo `ASSIGNED` và `PROCESSING` | `/tasks?status=ASSIGNED` và `/tasks?status=PROCESSING` |
| Manager | Chờ tôi duyệt lấy `pendingCount` từ `documentWorkflowApi.pending()`. Cần giao dùng `documentsApi.list()` với `INCOMING`, `incomingSourceStatus.assign` (`NEW`) và phòng hiện tại. | `/documents/pending-approvals` và `/documents/incoming?status=NEW&departmentId=<id>` |
| Admin | Đề xuất tổng tài khoản từ `usersApi.list()` và số phòng từ độ dài danh sách đã làm phẳng của `departmentApi.listTree()` | `/admin/users` và `/admin/departments` |

- [x] Dùng `canUseApprovalInbox` và `canRegisterIncoming` cho Manager. Thiếu phòng thì báo rõ và bỏ truy vấn cần giao. Chạy `npm test -- DashboardPage MyTasksPage DocumentWorkflow IncomingList`.

### A4. Tái sử dụng và vị trí đặt mã

| Phạm vi | Cách làm |
| --- | --- |
| Trong từng trang | Giữ xử lý gửi từ khóa trong Header, hàm tô sáng trong trang tìm kiếm và thẻ số liệu trong dashboard. `DocumentsTable` yêu cầu `onEdit` và `onDelete` nên dùng bảng kết quả chỉ đọc. Để các action sửa, duyệt, giao và nhận việc ở màn hình nghiệp vụ hiện có. |
| Trong Documents | Khi cả hai trang dùng cùng bộ lọc loại và phòng, tách phần đó cùng `loadFilterOptions` từ `DocumentsPage.tsx` sang `features/documents/components/DocumentFilters.tsx`. Dùng lại `categoryApi.listActive('DOC_TYPE')` và `departmentApi.listActive()`. |
| Trong `shared` | Xác minh lỗi chung trước khi sửa. Ví dụ Documents, My tasks và Users truyền `?? 0` khi chưa có tổng. Nếu tái hiện, cho `CrudToolbar` trong `shared/components/CrudPageLayout.tsx` ẩn tổng chưa biết và sửa nơi gọi tương ứng. Giữ số 0 khi API xác nhận rỗng. |

## B. Chốt với BE-6 và nối API thật

- [ ] **Sắp xếp.** [DocumentController](../../../../document-service/src/main/java/com/example/documentservice/controller/DocumentController.java) cho bỏ hướng. [DocumentService](../../../../document-service/src/main/java/com/example/documentservice/service/DocumentService.java) đang cố định `id DESC`. Chốt tham số và thứ tự mới nhất, cũ nhất trên toàn bộ kết quả. Kiểm tra qua hai trang.
- [ ] **Bộ lọc và số văn bản.** Đối chiếu một phản hồi thật với mock. FE dùng `documentTypeId`, BE dùng `docTypeId`. Xác nhận ý nghĩa `docNumber`, `incomingNumber` và số hiệu gốc. Hiện `documentNumber` chỉ khai báo ở `DocumentDetail`. Bổ sung trường cần hiển thị vào kiểu dòng danh sách và ánh xạ tại `features/documents/api/documentsApi.ts` khi cần.
- [ ] **Khớp riêng trong OCR.** Chốt đoạn trích từ BE để tô đúng từ khóa khi các cột khác không khớp. Tránh tải tệp hoặc gọi OCR cho từng dòng.
- [ ] **Kiểm tra tích hợp.** Cập nhật test `documentsApi.test.ts` và mock theo dữ liệu đã chốt. Tắt mock, thử cả hai lối tìm kiếm, đối chiếu quyền, tổng và kết quả. Kiểm tra riêng các nguồn số liệu dashboard với danh sách đích trên môi trường thật.

## C. Nghiệm thu theo 7 mục của thẻ

- [x] Tìm được từ header và tìm nâng cao có bộ lọc.
- [x] Kết quả tô đúng từ khóa, phân trang và sắp xếp đúng toàn bộ tập kết quả.
- [x] Employee thấy việc của mình, Manager thấy chờ duyệt và cần giao, Admin thấy tổng quan hệ thống. Số liệu khớp danh sách khi mở.
- [x] Rà mọi màn hình trong `access.ts` và route riêng trong `AppRouter.tsx`, gồm chi tiết và biểu mẫu. Kiểm tra đang tải, rỗng, lỗi và thử lại theo tình huống. OCR đã có các trạng thái này, cần kiểm tra lại trước khi sửa.
- [x] Đối chiếu màu sắc, khoảng cách và thông báo với các thành phần giao diện đang dùng.
- [ ] Kiểm tra trên Chrome và Firefox ở 1366×768 và xem thêm bố cục trên màn rộng hơn. Kiểm tra thao tác bàn phím, bảng, header và nút hành động.
- [ ] Tái hiện, sửa và kiểm tra lại từng lỗi giao diện Tester báo. Ghi kết quả theo mã lỗi. Điều kiện hoàn thành là không còn lỗi giao diện nghiêm trọng.

Sau triển khai, chạy `npm run check` trong `front-end` với `VITE_ENABLE_MOCKS=false` và `node .gitnexus/run.cjs detect-changes --scope all --repo docs` ở gốc. Chạy lại nếu kết quả đồ thị chưa đầy đủ. Ghi riêng kết quả mock, API thật và QA, kể cả mục còn chờ.

## Review Focus

- Hai phòng có cùng từ khóa — chỉ trả về và đếm văn bản người dùng được xem.
- Từ khóa có dấu, `+` hoặc `<` — URL giữ đúng nội dung và phần tô sáng hiển thị an toàn.
- Đổi truy vấn hoặc tài khoản khi đang tải — kết quả cũ không ghi đè dữ liệu mới.
- Một nguồn số liệu lỗi — thẻ đó báo lỗi, các thẻ còn lại vẫn hiển thị số đúng.
- Mở chi tiết rồi quay lại — giữ từ khóa, bộ lọc, thứ tự và trang đang xem.

**Phạm vi ảnh hưởng tại lần rà soát.** GitNexus đánh giá `DocumentList` ở mức `LOW`, do `DocumentsPage` gọi trực tiếp trong luồng đổi bộ lọc và mở văn bản. Các điểm dưới đây có mức `UNKNOWN`. Đã đối chiếu nơi gọi trong mã nguồn và cần kiểm tra hồi quy khi sửa.

| Luồng | Nơi gọi cần kiểm tra |
| --- | --- |
| Điều hướng | `App` gọi `AppRouter`, `AppLayout` hiển thị `Header`. Router, `Sidebar` và `safeDestination` cùng đọc `routes`. Router mở `DocumentsPage` và `DocumentDetailPage`. |
| Văn bản | `DocumentList` gọi `loadFilterOptions`. `DocumentList` và `OutgoingReplyLinksTab` gọi `documentsApi.list()`. `DocumentQuery` còn được dùng cho My tasks và Pending approvals. `mocks/handlers.ts` đăng ký `createDocumentHandlers`. |
| Bộ lọc | `CrudToolbar` được dùng ở Documents, My tasks, Records, Users, Departments, Organizations và Categories. |

## Kết quả kiểm chứng (14/12/2026, nhánh `feat/fe06-search-dashboard-ui`)

- **Mock:** `npm run check` với `VITE_ENABLE_MOCKS=false` đạt (lint, format, 258/258 test, build). Xem giao diện trên Chromium ở 1366×768 và 1920×1080 với dữ liệu mock.
- **Cách rà mục C "mọi màn hình":** đọc mã trạng thái tải, rỗng, lỗi của từng trang và hộp thoại. Chỉ Categories, Departments, Organizations thiếu nút thử lại, đã sửa và có test.
- **API thật:** chưa làm, chờ BE-6 (toàn bộ mục B). `sort` và `ocrSnippet` mới là quy ước của mock.
- **Còn chờ:** Firefox (máy chưa cài cho Playwright), môi trường thật, lỗi do Tester báo.
