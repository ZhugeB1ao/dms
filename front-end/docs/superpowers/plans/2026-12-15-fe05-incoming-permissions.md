# FE-5 · Cập nhật quyền đăng ký và giao lại văn bản đến

> Gia Huy · 15/12/2026 · US25 và US26 · Task frontend độc lập. Khi triển khai, dùng `superpowers:executing-plans` và đánh dấu từng bước sau khi kiểm chứng.

**Goal** — Cho phép nhân sự đăng ký văn bản đến tại phòng mình và xem lại văn bản đã đăng ký. Admin hoặc Manager đúng phòng có thể giao lại công việc chưa hoàn thành. Chỉ người đang được giao có thể nhận và hoàn thành công việc.

**Architecture** — Dùng lại Incoming correspondence, trang chi tiết, My tasks, Dashboard và `incomingDocumentsApi`. Tách từng quyền trong `permissions.ts`, dùng cùng điều kiện ở UI và MSW. Với API thật, lấy trạng thái, người được giao và phạm vi xem từ kết quả BE.

**Tech Stack** — React 19, TypeScript, React Router, Axios, MSW, Vitest, Testing Library, `FormData`, `AbortController` và các dialog hiện có.

**Spec** — Đối chiếu source `b346f4f` sau PR #30 với [kế hoạch FE-5 ban đầu](2026-12-06-fe05-incoming-processing.md), [quy tắc frontend](../../../AGENTS.md) và [kế hoạch tích hợp](2026-12-14-fe-api-integration.md). Tài liệu này cập nhật các quy tắc cũ về người đăng ký, người xem, phân công và giới hạn form. [FE-7/FE-8](2026-12-14-fe07-fe08-independent-modes.md) có lịch triển khai riêng. Hai bên kiểm tra hồi quy các tệp chung khi tích hợp.

## Global Constraints

- Chỉ sửa `front-end/` khi triển khai. Dùng thư viện hiện có, nhãn và thông báo UI tiếng Anh. Không đổi BE, không đặt thêm endpoint, không thay luồng mẫu, duyệt, thu hồi hay Pending approvals.
- Trong dev, `VITE_ENABLE_MOCKS=true` dùng MSW và `documentStore`. Với `false`, dùng Axios qua gateway. Mỗi phiên chỉ dùng một nguồn. Không đọc danh sách tài khoản Mock khi API thật lỗi. Trong test, MSW có thể đóng vai máy chủ để xác minh payload thật.
- Chạy npm tại `front-end/`. Đường dẫn `features/`, `mocks/` và `app/` tính từ `front-end/src/`. Các tên rút gọn còn lại tính từ `front-end/src/features/documents/`.
- Trước khi sửa symbol, chạy GitNexus query, context và impact upstream tại checkout hiện hành. Báo trước mức HIGH hoặc CRITICAL. Nếu UNKNOWN, tìm thêm nơi gọi bằng `rg`. Bảo toàn thay đổi có sẵn.
- Mỗi mục bắt đầu bằng test thể hiện hành vi thiếu. Chạy lệnh ở bước Red, xác nhận nguyên nhân thất bại, triển khai tối thiểu, chạy lại cùng lệnh khi Green và sau khi rà soát. Chỉ thay các kỳ vọng đã bị hợp đồng mới thay thế.

## Review Focus

1. Employee đăng ký được cần xem lại hồ sơ của mình. Quyền này không cho phép giao việc, đọc toàn bộ phòng hoặc tự thêm văn bản vào My tasks.
2. Khi Admin giao khác phòng, danh sách Employee phải thuộc phòng của **văn bản**. Thẻ Awaiting assignment hiện dùng chung điều kiện với nút đăng ký, cần tách để Employee không nhận thẻ của Manager.
3. Giao lại khi đang xử lý đưa công việc về ASSIGNED. Kiểm tra người cũ mất quyền xử lý, người mới phải nhận lại và lịch sử các lần giao được bảo toàn.
4. Kiểm tra song song với FE-7/8 ở `permissions.ts`, `mocks/documentHandlers.ts`, Documents, chi tiết và Dashboard. Văn bản cũ có `direction=INCOMING` nhưng thiếu `incoming` không phải bản đã đăng ký. Phần chặn duyệt nhầm thuộc mục 8.4 trong plan FE-7/8.

## 1. Quyền và hợp đồng

Nguồn chuẩn gồm [IncomingController](../../../../document-service/src/main/java/com/example/documentservice/controller/IncomingController.java), [IncomingService](../../../../document-service/src/main/java/com/example/documentservice/service/IncomingService.java), [DocumentService.visibleTo](../../../../document-service/src/main/java/com/example/documentservice/service/DocumentService.java), [RegisterIncomingRequest](../../../../document-service/src/main/java/com/example/documentservice/dto/RegisterIncomingRequest.java) và [IncomingCommandRequest](../../../../document-service/src/main/java/com/example/documentservice/dto/IncomingCommandRequest.java).

| Thao tác | Employee | Manager | Admin |
| --- | --- | --- | --- |
| Register incoming | Phòng của mình | Phòng của mình | Phòng của mình |
| Xem văn bản đến đã đăng ký | Người đăng ký hoặc đang được giao | Phòng mình hoặc bản mình đăng ký | Mọi phòng |
| Xem ứng viên, Assign và Reassign | Không | Phòng văn bản trùng phòng mình | Mọi phòng |
| Accept task / Complete task | Đúng người đang được giao và đúng trạng thái | Không có quyền làm thay | Không có quyền làm thay |

Các nút đăng ký cần phiên có phòng xác định. Nếu thiếu phòng hoặc không tải được danh mục, giải thích và chặn ghi đến khi đủ dữ liệu. Luôn kiểm tra danh tính đang được giao khi nhận hoặc hoàn thành. BE chỉ cho chọn Employee đang hoạt động thuộc phòng văn bản lúc giao.

| HTTP dưới `/api/documents` | Dữ liệu và kết quả dự kiến |
| --- | --- |
| POST `/incoming/register` | Multipart `registration` chứa JSON và `file` tùy chọn. BE lấy người đăng ký và phòng từ phiên, cấp số đến. 201 trả `NEW`, `ownerId`, `incomingNumber` và `incoming`. |
| GET `/{id}/incoming/assignees` | Trả `{ id, name }[]` theo văn bản. Mở ở NEW, ASSIGNED hoặc PROCESSING cho người có quyền giao. |
| POST `/{id}/incoming/transition` | Gửi `{ action: 'assign', assigneeId, instructions, dueAt }`, `{ action: 'accept' }` hoặc `{ action: 'complete', result }`. API thật bỏ `version` và trả 200 kèm văn bản. Mock kiểm tra `version` và tăng một lần khi thành công. |
| GET `/incoming/my-tasks` | Lọc theo người đang được giao, `status`, `page` từ 0 và `size`. Giữ phân trang, bộ lọc và đường về ở FE. Dùng `totalElements` sau lọc. |

| Trạng thái đầu | Lệnh | Trạng thái sau | Điều kiện |
| --- | --- | --- | --- |
| NEW | assign | ASSIGNED | Chọn Employee hợp lệ và nhập hướng dẫn |
| ASSIGNED hoặc PROCESSING | assign | ASSIGNED | Ghi lần giao mới, thay người hiện hành, yêu cầu nhận lại |
| ASSIGNED | accept | PROCESSING | Người hiện đang được giao |
| PROCESSING | complete | COMPLETED | Người hiện đang được giao, có kết quả |
| COMPLETED | Không cho giao lại, nhận hoặc hoàn thành thêm | COMPLETED | Chặn cả tải ứng viên và ghi sai trạng thái |

## 2. Ảnh hưởng trước khi triển khai

| Luồng và nơi gọi | Kết quả GitNexus upstream và đối chiếu mã |
| --- | --- |
| `DocumentsPage → canRegisterIncoming`, `DashboardPage → Overview → canRegisterIncoming`, `hasIncomingAuthority → canRegisterIncoming` | `canRegisterIncoming` LOW. Đồ thị nhận diện caller phân quyền. JSX cho thấy thêm nút đăng ký và thẻ Dashboard. `Overview` LOW. |
| `DocumentDetailView → IncomingTaskActions → canRunIncomingAction → hasIncomingAuthority` | `hasIncomingAuthority` LOW. `canRunIncomingAction` và `IncomingTaskActions` UNKNOWN, đã đối chiếu JSX và luồng `IncomingTaskActions → transition`. |
| `DocumentsPage → RegisterIncomingDialog`, `IncomingTaskActions → AssignIncomingDialog`, `DocumentDetailView → IncomingAssignmentHistory` | UNKNOWN, đã xác minh nơi render, API và phản hồi trong mã. |
| `mocks/handlers.ts → createIncomingDocumentHandlers`, các handler document, workflow, dossier và outgoing dùng `canViewDocument` | Hàm tạo handler UNKNOWN, xác nhận bằng mã. `canViewDocument` LOW, có caller `hasWorkflowAuthority`. Kiểm tra hồi quy quyền xem và thao tác. |
| `incomingDocumentsApi.register/transition → fromDocumentDetail` | MEDIUM, dùng chung với ba hàm tạo, đọc, sửa và chuyển trạng thái workflow. Chỉ chỉnh ánh xạ nếu có test hợp đồng chứng minh dữ liệu bị mất. |

## 3. Checklist triển khai

### 5.1 · Tách quyền đăng ký, xem và phân công

**Tệp** — `permissions.ts`, `permissions.test.ts`, `pages/DocumentsPage.tsx`, `pages/IncomingList.test.tsx`, `features/dashboard/pages/DashboardPage.tsx`, `features/dashboard/pages/DashboardPage.test.tsx`, `mocks/documentHandlers.ts` và `mocks/incomingDocumentHandlers.test.ts`.

- [ ] **Red** — Thay ca Employee chỉ xem khi được giao và kỳ vọng 403 khi Employee đăng ký bằng bảng quyền mục 1. Kiểm tra Employee đăng ký thấy văn bản ở danh sách và chi tiết ngay khi NEW. Employee khác cùng phòng không thấy nếu chưa được giao. Chạy `npm test -- permissions IncomingList DashboardPage incomingDocumentHandlers`.
- [ ] **Green** — Cho `canRegisterIncoming` nhận ba role có phòng. Dùng ID `createdBy` từ `ownerId` hoặc ID assignee để xét quyền xem bản đã đăng ký, không so tên hiển thị. Tách điều kiện giao trong `hasIncomingAuthority` khỏi quyền đăng ký. Thay kiểm tra Manager cố định trong handler đăng ký. Chặn Employee tự gọi danh sách ứng viên hoặc tự giao qua HTTP.
- [ ] **Green** — Đề xuất giữ thẻ `Awaiting assignment` theo phạm vi Dashboard hiện tại cho Manager có phòng. Dùng điều kiện riêng, giữ bộ lọc `direction=INCOMING`, `status=NEW` và đúng phòng cho cả số đếm lẫn liên kết. Admin giao mọi phòng từ chi tiết. Không tự thêm thẻ toàn hệ thống. Giữ `incomingSourceStatus.assign` dùng cho bộ lọc NEW hoặc thay bằng giá trị NEW rõ ràng khi tách logic giao lại.
- [ ] **Kiểm chứng** — Chạy lại test, xác minh Employee không thấy thẻ hoặc phát request đếm việc cần giao. Phiên thiếu phòng không gửi đăng ký. Kiểm tra My tasks không tự thêm bản chỉ do mình đăng ký. Giữ quyền xem bản đi, nội bộ và quyền sửa bản thảo hiện hữu.

### 5.2 · Đăng ký đúng người, phòng và dữ liệu

**Tệp** — `components/incoming/RegisterIncomingDialog.tsx`, `api/incomingDocumentsApi.ts`, `api/documentWire.ts`, `mocks/documentHandlers.ts`. Test ở `pages/RegisterIncomingDialog.test.tsx`, `api/documentBackend.test.ts`, `mocks/incomingDocumentHandlers.test.ts` và `mocks/documentHandlers.test.ts`.

- [ ] **Red** — Viết ca `registers incoming documents in the caller's department for all three roles`. Kiểm tra nhãn người đăng ký đúng từng role, multipart có và không có file, chỉ một POST, `expect(doc).toMatchObject({ status: 'NEW', createdBy: 3, departmentId: 1 })` cho `employee`. Chạy `npm test -- RegisterIncomingDialog documentBackend incomingDocumentHandlers documentHandlers`.
- [ ] **Green** — Giữ `+ Register incoming` ở Incoming correspondence. Bỏ chữ Manager cố định, dùng thông tin phiên. Hiển thị phòng chỉ đọc. JSON gồm `originalNumber`, `sendingOrganizationId`, `receivedDate`, `dueAt`, `summary`, `documentTypeId`, `urgencyId`, `confidentialityId`. Không gửi owner, phòng, số đến hay quyền từ client. Dùng số đến từ BE khi có, Mock cấp số thử riêng trong phiên.
- [ ] **Red → Green** — Kiểm tra chuỗi trắng và hai biên 100/101 cho số văn bản gốc, 2.000/2.001 cho trích yếu. Cập nhật giới hạn 120 và 1.000 đang có trong form và MSW theo DTO. Nếu FE-7 đã cập nhật validator chung, dùng lại giới hạn đã đúng. Nếu làm FE-5 trước, giữ nguyên hành vi tạo trắng ngoài phạm vi. Kiểm tra hạn không trước ngày nhận theo giờ Việt Nam, cơ quan hoặc danh mục ngưng hoạt động và tệp không hợp lệ.
- [ ] **Kiểm chứng** — Khi nhận 201 cập nhật danh sách đúng một lần, giữ ID và người đăng ký, hiển thị tệp và History. Với 400/422 giữ form và focus vào lỗi đầu, 413/415 báo lỗi tệp, 503 cho tải lại dữ liệu cần đọc. Không tự lặp POST nếu mất phản hồi. Chạy lại test cùng `npm test -- DocumentFormDialog DocumentsRegression`.

### 5.3 · Giao và giao lại trước khi hoàn thành

**Tệp** — `permissions.ts`, `components/incoming/IncomingTaskActions.tsx`, `components/incoming/AssignIncomingDialog.tsx`, `components/incoming/IncomingFormDialog.tsx`, `mocks/incomingDocumentHandlers.ts`, `api/incomingDocumentsApi.ts`. Test ở `permissions.test.ts`, `pages/AssignIncomingDialog.test.tsx`, `mocks/incomingDocumentHandlers.test.ts` và `api/documentBackend.test.ts`.

- [ ] **Red** — Thử Admin phòng 1 giao văn bản phòng 2, Manager cùng và khác phòng, Employee là người đăng ký. Kiểm tra cả GET ứng viên và POST assign ở bốn trạng thái. Chạy `npm test -- permissions AssignIncomingDialog incomingDocumentHandlers documentBackend`.
- [ ] **Green** — Dùng cùng điều kiện trạng thái cho UI, GET ứng viên và POST assign trong MSW. Giữ accept chỉ ở ASSIGNED, complete chỉ ở PROCESSING. Khi đã được giao, hiển thị `Reassign` và tái sử dụng dialog. Tải ứng viên theo ID văn bản, không dùng phòng của Admin. Chặn gửi nếu chưa chọn được Employee hợp lệ. Hiện trạng thái tải, rỗng, lỗi và Retry.
- [ ] **Green** — Kiểm tra lại người nhận khi gửi. Hướng dẫn từ 1 đến 1.000 ký tự, không nhận chuỗi trắng. Điền hạn hiện tại, khi bỏ qua `dueAt` trong API thì giữ hạn cũ. Khi giao lại cập nhật assignee, người giao, hướng dẫn, hạn và trạng thái ASSIGNED. Thay `assigneeIds` và `incoming.assignment` đồng thời, ghi thêm một sự kiện, giữ lịch sử cũ.
- [ ] **Kiểm chứng** — Thử người bị khóa sau khi mở dialog, Employee khác phòng, hạn sai và giao sau COMPLETED. Kiểm tra 404 khi không còn thấy văn bản, 403 khi thấy nhưng không có quyền, 409 khi sai trạng thái hoặc version Mock. Với lỗi dữ liệu kiểm tra 400 thật và 422 Mock. Khóa thao tác cũ, tải lại khi cần, không thêm lịch sử cho lần thất bại. Chạy lại nhóm test.

### 5.4 · Người nhận hiện tại, My tasks và lịch sử

**Tệp** — `pages/DocumentDetailPage.tsx`, `pages/MyTasksPage.tsx`, `components/incoming/CompleteIncomingTaskDialog.tsx`, `components/incoming/IncomingAssignmentHistory.tsx`, `mocks/incomingDocumentHandlers.ts`. Test ở `pages/IncomingProcessing.test.tsx`, `pages/MyTasksPage.test.tsx`, `pages/DocumentDetailPage.test.tsx`, `api/documentBackend.test.ts` và `features/dashboard/pages/DashboardPage.test.tsx`.

- [ ] **Red** — Mở rộng luồng một ID bằng hai Employee A và B cùng phòng. Giao A → A nhận → giao lại B → A thử hoàn thành → B nhận → B hoàn thành. Chạy `npm test -- IncomingProcessing MyTasksPage DocumentDetailPage documentBackend DashboardPage`.
- [ ] **Green** — Làm mới chi tiết, quyền và lịch sử theo phản hồi. Sau giao lại, việc biến mất khỏi My tasks của A và hiện ở ASSIGNED của B khi tải lại. A vẫn xem nếu là người đăng ký. B phải nhận trước khi hoàn thành với kết quả có nội dung tối đa 1.000 ký tự. Dùng thông tin thực có từ History, giữ nhãn `Work assigned` khi thiếu tên người nhận cũ.
- [ ] **Kiểm chứng** — Kiểm tra đúng chuỗi `register → assign → accept → assign → accept → complete`, chỉ một người được giao hiện hành. Kiểm tra 204 nếu có thì chỉ GET lại, đổi tài khoản giữa lần đọc, phản hồi trễ, bấm hai lần, bộ lọc và trang cuối trống. Chạy lại nhóm test cùng `npm test -- dossierHandlers outgoingDocumentHandlers DocumentWorkflow`.

## 4. Nghiệm thu độc lập

- [ ] **Mock** — Tại `front-end/` đặt `$env:VITE_ENABLE_MOCKS = 'true'` trong PowerShell rồi chạy `npm run dev`. Dùng cùng một tab, đổi người bằng logout/login. Dùng `other` phòng 2 đăng ký, `manager` phòng 1 không thể giao, `admin` giao cho `other`, người này nhận, sau đó `staff07` là Manager phòng 2 giao lại cho `staff03` là Employee phòng 2. Xác minh quyền xem và xử lý của cả hai rồi hoàn thành. Thử giao lại từ ASSIGNED trong ca riêng.
- [ ] **Hợp đồng HTTP** — Xác minh bốn endpoint ở mục 1, đúng multipart, không gửi version thật và không đoán ID người nhận. Thử 401/403/404/409/503, mất kết nối và dữ liệu rỗng. Xác nhận lỗi không đổi nguồn dữ liệu.
- [ ] **Gateway thật** — Dừng Vite của phiên Mock, đặt `$env:VITE_ENABLE_MOCKS = 'false'`, khởi động lại và mở phiên sạch. Đối chiếu [OpenAPI document-service](http://localhost:8085/v3/api-docs) với source và phiên bản đang chạy. Nếu quyền cũ còn hiệu lực, ghi rõ phần chưa thể xác minh. Chỉ chạy luồng ghi với tài khoản và dữ liệu thử được phép. Ghi riêng kết quả Mock, hợp đồng và gateway.
- [ ] **Hồi quy** — Kiểm tra bàn phím, focus, modal, `role="alert"` và `role="status"`. Chạy `npm run check` tại `front-end/`. Tại gốc chạy `node .gitnexus/run.cjs detect-changes --scope all --repo docs`, `git diff --check -- front-end` và `git status --short -- front-end`. Chạy lại nếu graph partial hoặc truncated. Rà riêng tệp mới và nêu mức rủi ro còn lại.

**Mốc bàn giao** — Ba role đăng ký đúng phòng, người đăng ký xem lại được, chỉ Admin và Manager đúng phòng giao hoặc giao lại, chỉ người hiện tại nhận và hoàn thành, lịch sử không mất lần giao cũ. Báo kết quả từng chế độ độc lập với FE-7/FE-8.
