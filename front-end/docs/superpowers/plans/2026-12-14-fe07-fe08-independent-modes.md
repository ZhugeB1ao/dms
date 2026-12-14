# FE-7 và FE-8 · Kế hoạch triển khai hai chế độ độc lập

> Gia Huy · Cập nhật 15/12/2026 theo `b346f4f` · Đã triển khai ở frontend. Xem [biên bản 32 ca Playwright](../specs/2026-12-15-fe07-fe08-playwright.md) để đối chiếu kết quả từng môi trường. Còn cần xác minh Manager thật, quyền thu hồi của Admin và công bố lại sau thu hồi trên BE local.

**Goal** — Người soạn chọn mẫu để mở ngay bản thảo có thể sửa. Admin quản lý mẫu và thứ tự duyệt theo loại văn bản. Người duyệt xử lý đúng lượt và người có quyền xem biết văn bản đang ở cấp nào.

**Architecture** — Dùng các trang, API và quyền trong `features/documents`. Một phiên ứng dụng chọn một nguồn dữ liệu qua `env.mockEnabled`. Trong dev Mock, MSW dùng chung kho văn bản FE-3/FE-4. Trong chế độ thật, Axios gọi gateway và các màn hình lấy trạng thái từ phản hồi BE. Quyết định cho Pending approvals là **phương án A**.

**Tech Stack** — React 19, TypeScript 6, React Router 8, Vite 8, Tailwind 4, Axios, MSW 3, Vitest 5, Testing Library, `FormData`, `AbortSignal` và `<dialog>` của dự án.

**Spec** — Checklist Trello FE-7 (US17, phụ thuộc FE-3 và BE-7, chưa chốt sprint) và FE-8 (US30, phụ thuộc FE-4 và BE-8, sau v1.0). Bảng nghiệm thu cuối tài liệu ghi đủ 14 mục. Đối chiếu [FE-3](../../document-drafts-acceptance.md), [FE-4](2026-11-23-fe4-approval-publication.md), [kế hoạch tích hợp hiện có](2026-12-14-fe-api-integration.md) và [quy tắc frontend](../../../AGENTS.md). Quyết định của người dùng ngày 14/12 về inbox thật thay thế cách đếm bằng việc tải toàn bộ trang trong kế hoạch tích hợp. Quyền và kết quả Recall ở mục 8.7 thay quy tắc FE-4 cũ. Đăng ký, giao và giao lại văn bản đến thuộc [task FE-5 riêng](2026-12-15-fe05-incoming-permissions.md), có thể làm và nghiệm thu độc lập.

### Thay đổi sau lần pull ngày 15/12

| Nguồn đối chiếu trong checkout hiện tại | Điều chỉnh cần thực hiện |
| --- | --- |
| [TemplateService](../../../../document-service/src/main/java/com/example/documentservice/service/TemplateService.java) và [AttachmentService](../../../../document-service/src/main/java/com/example/documentservice/service/AttachmentService.java) | Giữ API mẫu trong document-service sau khi tích hợp file-service. Kiểm tra sửa không đổi tệp, tạo bản sao và xử lý lỗi ở 7.1–7.4. |
| [ApprovalFlowService](../../../../document-service/src/main/java/com/example/documentservice/service/ApprovalFlowService.java) và [WorkflowService](../../../../document-service/src/main/java/com/example/documentservice/service/WorkflowService.java) | Tách kiểm tra lúc Admin lưu với kiểm tra mọi cấp khi chủ văn bản trình. Thêm ca mất người duyệt ở cấp sau, xử lý văn bản đến cũ và thu hồi theo US23. |
| [DocumentFilter](../../../../document-service/src/main/java/com/example/documentservice/dto/DocumentFilter.java) và [DocumentService](../../../../document-service/src/main/java/com/example/documentservice/service/DocumentService.java) | Danh sách người dùng được xem có thể chứa văn bản chưa đến lượt họ hoặc đã duyệt xong. Chưa có endpoint hay bộ lọc theo lượt. Giữ phương án A. |

## Global Constraints

- Phạm vi thay đổi là `front-end/`. Dùng API BE-7/BE-8 hiện hành, thư viện có sẵn và nhãn tiếng Anh. Chạy lệnh npm tại `front-end/`. Đường dẫn mã nguồn tính từ `front-end/src/`. Các tên rút gọn bắt đầu bằng `api/`, `pages/`, `components/` và `hooks/` thuộc `features/documents/`. Riêng `DashboardPage.test.tsx` nằm cạnh `features/dashboard/pages/DashboardPage.tsx`.
- Tách biệt cả dữ liệu danh mục, tài khoản, văn bản, tệp và lượt duyệt. Mất kết nối hoặc lỗi quyền phải hiện lỗi tương ứng. Giữ nguyên nguồn dữ liệu trong suốt phiên. Đổi chế độ bằng cách khởi động lại Vite và mở phiên trình duyệt sạch.
- Mô phỏng thao tác ghi bằng MSW. Kiểm tra đọc trên gateway khi có phiên hợp lệ. Chỉ nghiệm thu ghi thật trên dữ liệu thử nghiệm được phép. Phân biệt kết quả test hợp đồng với kết quả chạy xuyên dịch vụ.
- Giữ tạo trắng FE-3 và bộ lọc FE-6. Trong FE-7/8 chỉ kiểm tra hồi quy luồng tiếp nhận và chặn duyệt nhầm văn bản đến ở 8.4. Giao diện đăng ký, phân công, My tasks và thẻ Awaiting assignment thuộc FE-5. Dùng `useFetch`, `useDocumentMutation` và cơ chế khóa đang có. Hủy yêu cầu cũ khi đổi tài khoản, loại hoặc trang. Thử lại một lần đọc không được lặp thao tác ghi.
- Trước khi sửa từng symbol, chạy lại GitNexus upstream tại checkout đang làm, kiểm tra nơi gọi bằng `rg` khi `UNKNOWN`, báo trước cho người dùng khi `HIGH` hoặc `CRITICAL`. Chỉ đưa phần thay đổi của từng nhiệm vụ vào lần rà soát tương ứng.
- Mỗi nhiệm vụ đi qua **Red → Green → rà soát**. Chạy lệnh ở dòng Red sau khi viết test và ghi nhận lỗi đúng với hành vi cần bổ sung. Lặp lại lệnh sau thay đổi tối thiểu, yêu cầu tất cả ca đạt rồi mới đánh dấu. Giữ các test đã bảo vệ hành vi còn hiệu lực.

## Review Focus

1. Một yêu cầu Mock bị MSW bỏ qua có thể chạm gateway. Kiểm tra đường dẫn tĩnh trước `/documents/:id` và thử thiếu handler ở M1.
2. Template cho phép trích yếu 2.000 ký tự, editor FE-3 hiện giới hạn 1.000. Kiểm tra lưu nguyên chuỗi và tệp độc lập ở 7.2–7.3.
3. Nhấn Use hai lần, quay lại hoặc đọc chi tiết lỗi sau HTTP 201 có thể tạo bản thảo trùng. Kiểm tra số lần POST và mở editor một lần ở 7.3.
4. Phân biệt quyền xem, giữ lượt, xử lý thay và thu hồi. Kiểm tra Manager khác phòng, Admin, chủ văn bản và `INCOMING` cũ thiếu `incoming` ở 8.3–8.7.
5. Thử vô hiệu hóa người duyệt trước và sau Submit. Kiểm tra bản chụp, phiên bản, thông báo khi mất quyền đọc và số cũ lưu trong lịch sử sau Recall.

## 1. Quyết định nghiệp vụ và phạm vi

| Tình huống | Mock trong dev · `VITE_ENABLE_MOCKS=true` | API thật · `VITE_ENABLE_MOCKS=false` |
| --- | --- | --- |
| Bootstrap | Khởi động MSW trước React. Dữ liệu trong phiên dùng chung giữa các lần đăng nhập trên cùng tab. | Dùng `api` và `authHttp` hiện có. Bản build production dùng API thật theo `config/env.ts`. |
| Templates, Approval flows | MSW triển khai đúng đường dẫn và payload của hai nhóm API. | Dùng `templatesApi` và `approvalFlowsApi` qua gateway. |
| Trình loại đã có cấu hình | Kiểm tra mọi cấp trước khi ghi, chụp thứ tự, chuyển từng lượt, cấp cuối công bố. Giữ `version` của FE-4. | Đọc cấu hình, POST submit với `{}`. BE kiểm tra lại mọi cấp. Kể cả chỉ có một cấp, duyệt cuối sẽ công bố. |
| Loại chưa cấu hình | Giữ bộ chọn người duyệt và luồng một cấp FE-4 hiện có. | BE yêu cầu `approverId`. FE hiện chưa có nguồn danh sách reviewer phù hợp cho mọi người trình. Giữ hướng dẫn liên hệ Admin và khóa Submit khi thiếu lựa chọn. |
| Pending approvals, tổng trong Documents và thẻ Dashboard | Lọc đúng lượt trước khi phân trang. Hiện 0 khi đọc thành công và thật sự rỗng. | Cả ba nơi cùng hiện `Pending approvals are not available yet.` cho người có quyền. Không quét trang, suy diễn tổng, hiện 0 giả hay dùng Mock thay thế. |
| Chi tiết `/documents/:id` | Đọc đúng bản thảo/lượt trong `documentStore`. | Mở theo quyền từ Documents, Search hoặc liên kết hợp lệ. Các thao tác theo lượt vẫn hoạt động độc lập với inbox. |
| Recall từ chi tiết | Lệnh `recall` kèm lý do và phiên bản. Trả về `DRAFT` với `revoked=true`. | POST `/{id}/revoke` với lý do, đọc số và ngày ban hành từ kết quả mới. Giữ số cũ trong History. |

**Lộ trình** — Ghi nhận M0, làm M1 → 7.1–7.4 → 8.1–8.7 → nghiệm thu kết hợp. M0 chỉ ảnh hưởng kết luận về môi trường thật. Sau M1 có thể thử FE-8 bằng bản thảo tạo trắng. FE-7 hoạt động độc lập với cấu hình duyệt. Lịch sprint theo Trello.

### Điểm xuất phát trong working tree

| Hạng mục | Đã có trong nhánh | Việc cần làm |
| --- | --- | --- |
| FE-7 | `/templates`, `TemplatesPage`, `TemplateDialog`, `templatesApi`. Use template hiện chuyển sang chi tiết. | Hoàn thiện luồng Mock, lối vào từ Documents và tự mở Edit draft. |
| FE-8 | `/admin/approval-flows`, `ApprovalFlowsPage`, `FlowEditor` hỗ trợ thêm, bỏ, lưu, xóa cấu hình. | Thêm đổi thứ tự và lỗi theo cấp. MSW cần cấu hình, bản chụp và chuyển lượt. |
| Thông tin duyệt | `fromDocumentDetail` đã đọc `approvalStep`, `reviewerId` và `reviewerDepartmentId`. Trang chi tiết đang dùng `reviewerName`. | Hiện cấp và đối tượng hiện giữ lượt bằng những trường thực sự có. |
| Inbox | `api/approvalInbox.ts` và `managerTurns` đọc các trang `PENDING_PUBLICATION`. `readAllPages` cũng phục vụ danh sách tài khoản cấu hình. | Ngừng cách lấy inbox đó theo phương án A. Duy trì phân trang tài khoản Admin. |
| Recall | `documentWorkflowApi.transition` đã đổi `recall` thành `revoke`. `permissions.ts` giới hạn Manager, Mock còn trả `RECALLED`. | Cập nhật quyền, trạng thái, cờ thu hồi, ngày ban hành và số cũ trong lịch sử ở 8.7. |
| Test | `pages/DocumentSetup.test.tsx` dùng phản hồi giả lập theo hợp đồng thật. MSW chạy trong trình duyệt hiện thiếu handler cho templates và approval-flows. | Bổ sung kiểm thử với bộ handler mặc định và kiểm tra đường đi của từng request. |

### Người dùng và quyền

| Thao tác | Employee | Manager | Admin |
| --- | --- | --- | --- |
| Dùng mẫu đang hoạt động | Có | Có | Có |
| Quản lý mẫu, xem mẫu ngưng dùng, sửa quy trình | Ẩn, chặn ghi | Ẩn, chặn ghi | Có |
| Trình bản thảo đi hoặc nội bộ | Chủ sở hữu | Chủ sở hữu | Chủ sở hữu |
| Xem chi tiết và cấp hiện tại | Theo quyền xem | Theo quyền xem | Theo quyền xem |
| Inbox Mock | Chặn truy cập | Lượt đích danh hoặc phòng đang quản lý | Giữ route đóng. Mở cho lượt đích danh là đề xuất riêng. |
| Approve / Reject từ chi tiết có cấu hình | Ẩn | Đúng lượt, kể cả khác phòng | Đúng lượt hoặc xử lý thay |
| Recall khi `PUBLISHED` | Ẩn | Chỉ phòng ban hành | Mọi phòng |

Chủ văn bản không được tự Approve, kể cả Admin. Cho phép Reject nếu người đó giữ lượt hoặc là Admin có quyền xử lý thay. Kiểm tra từng nút riêng. Với Mock chưa cấu hình, giữ các bước trình, duyệt, từ chối và công bố riêng của FE-4. Cả hai nhánh dùng quy tắc Recall mới ở 8.7. Giữ hai URL inbox cho Manager trong phạm vi hiện tại.

### Bản đồ ảnh hưởng trước khi lập kế hoạch

GitNexus `docs` · `feat/fe06-search-dashboard-ui` · HEAD và chỉ mục `b346f4f`. Mốc GitNexus MCP trước khi cập nhật tài liệu gồm 43 tệp, 90 symbol, 11 luồng, mức **HIGH** cho tập thay đổi sẵn có. Kiểm tra lại khi bắt đầu từng việc vì có cả tệp chưa được Git theo dõi.

| Luồng / nơi gọi đã đối chiếu | Kết quả upstream |
| --- | --- |
| `AppRouter → TemplatesPage → TemplateDialog` và `templatesApi.createDraft → DocumentDetailPage → DocumentDetailView` qua điều hướng | `createDraft` và `DocumentDetailView` LOW. Hai component template UNKNOWN, đã kiểm tra JSX. |
| `DocumentsPage → DocumentList → DocumentFormDialog` và `DocumentDetailView → DocumentFormDialog` | `DocumentList` LOW, form UNKNOWN. `validate` trong `createDocumentHandlers` LOW, dùng chung tạo/sửa và tiếp nhận. |
| `AppRouter → ApprovalFlowsPage → FlowEditor → approvalFlowsApi.get`, `submissionOptions → get` | `FlowEditor` và `get` LOW. Trang, object API và `submissionOptions` UNKNOWN. |
| `DocumentDetailView → DocumentWorkflowActions → SubmitForApprovalDialog`, `canRunWorkflowAction` và `transition` | UNKNOWN qua JSX và phương thức object. `holdsManagerTurn` LOW, còn có caller `managerTurns`. |
| `DashboardPage → Overview` và `DocumentList → pendingCount`, `PendingApprovalsPage → PendingApprovalsList → pending → approvalInbox` | `Overview`, `PendingApprovalsList`, `pending`, `approvalInbox`, `managerTurns` và `readAllPages` LOW. `pendingCount` UNKNOWN. |
| `DocumentsPage`, `DashboardPage` và `DocumentDetailPage` dùng `canUseApprovalInbox`. `canRunWorkflowAction` và handler chuyển trạng thái dùng `hasWorkflowAuthority`, hàm này gọi `canUseApprovalInbox` và `canViewDocument`. | `canUseApprovalInbox`, `hasWorkflowAuthority` và `canViewDocument` LOW. Kiểm tra riêng quyền thu hồi khi thay đổi quyền inbox. |
| `main.tsx → browser.ts → browserHandlers`, `handlers → createDocumentWorkflowHandlers / createDocumentHandlers` | UNKNOWN, xác nhận trong `mocks/handlers.ts`, `test/documentFeature.tsx` và các handler đọc `documentStore`. |
| `documentsApi.create/get/update`, `documentWorkflowApi.transition`, `incomingDocumentsApi.register/transition` → `fromDocumentDetail` | MEDIUM, 6 nơi gọi. Kiểm tra cả dữ liệu thiếu trường tùy chọn. `documentsApi.history → fromDocumentHistory` LOW. |
| `DocumentDetailView → DocumentHistoryTab` và `DocumentWorkflowActions → WorkflowReasonDialog` | UNKNOWN, xác nhận qua JSX cho luồng Recall và đọc lịch sử. |
| `WorkflowService.submit → someoneElseCanApprove` | CRITICAL nếu sửa BE. Chỉ dùng làm căn cứ cho test hợp đồng và MSW ở 8.3. |

`UNKNOWN` là giới hạn của đồ thị. Đã kiểm tra thêm các chỗ dùng trong router, JSX, lời gọi API và MSW bằng tìm kiếm mã nguồn. Đánh giá lại trên diff từng nhiệm vụ.

## 2. Điều kiện chung cho hai chế độ

### M0 · Đối chiếu phiên bản trước khi nghiệm thu API thật

- [ ] Lấy source trong repo ở `b346f4f` làm mốc sau PR #30 và #32. Bỏ tham chiếu đến bản ZIP rời. Đối chiếu [WorkflowController](../../../../document-service/src/main/java/com/example/documentservice/controller/WorkflowController.java), [TemplateController](../../../../document-service/src/main/java/com/example/documentservice/controller/TemplateController.java) và [ApprovalFlowController](../../../../document-service/src/main/java/com/example/documentservice/controller/ApprovalFlowController.java) với [OpenAPI của document-service](http://localhost:8085/v3/api-docs). Kiểm tra quyền Admin ở `revoke`, đường dẫn templates, approval-flows và các trường của DocumentResponse.
- [ ] Lần kiểm tra gần nhất OpenAPI vẫn mô tả quyền cũ. Kiểm tra phiên bản JAR được [start-dev.sh](../../../../start-dev.sh) chọn. Nếu lệch, ghi rõ phần chưa xác minh. Khi được phép nghiệm thu môi trường dev, build lại bản đã pull và khởi động lại đúng service bị lệch nếu cần. Đối chiếu lại OpenAPI và phản hồi qua gateway bằng tài khoản thử nghiệm. Không dùng riêng mô tả OpenAPI để kết luận quyền thực tế.
- [ ] Tiếp tục Mock và test hợp đồng khi dịch vụ chưa đồng bộ. Ghi riêng kết quả từng môi trường ở mục 5, không tự đổi chế độ khi lỗi.

### M1 · Khóa nguồn dữ liệu theo phiên

**Tệp** — `config/env.ts`, `main.tsx`, `mocks/browser.ts`, `mocks/handlers.ts`, `mocks/handlers.test.ts`, `test/documentFeature.tsx` và `test/mockDocumentContract.ts`. Kiểm tra `shared/api/http.ts`.

- [ ] **Red** — Viết ca `blocks an unhandled document request in mock mode`. Với MSW và URL thử thuộc `/api/documents/` chưa có handler, kỳ vọng `expect(forwardedRequests).toHaveLength(0)` cùng lỗi nhận biết được. Dùng spy ở lớp vận chuyển, kể cả khi test thất bại. Chạy `npm test -- handlers.test.ts http.test.ts`.
- [ ] **Green** — Dùng `env.mockEnabled` hiện có. Trong dev Mock, dùng chung `/__mock/api` cho MSW và Axios để tách khỏi proxy `/api` của Vite khi worker ngừng bắt request, kể cả khi máy có `VITE_API_BASE_URL` trỏ gateway. Ưu tiên handler cụ thể trước route động. Chặn yêu cầu API FE-7/8 bị bỏ sót bằng handler cuối trong bộ browser hoặc quy tắc lỗi theo URL. Phạm vi bao gồm danh mục, phòng, tài khoản và phiên đăng nhập dùng cho hai task. Cho phép Vite tải tài nguyên.
- [ ] **Kiểm chứng** — Chạy lại test. Đảm bảo worker khởi động xong mới render. Với `false`, kiểm tra bootstrap bỏ qua worker và lỗi 503 đi về UI. MSW trong Vitest chỉ dùng để quan sát/giả lập HTTP, không tự đổi giá trị `env.mockEnabled` của ca API thật. Khôi phục giá trị cũ sau từng ca.

## 3. FE-7 · Từ mẫu đến bản thảo có thể sửa

### 7.1 · Quản lý mẫu trong MSW

**Tệp** — Tạo `mocks/templateHandlers.ts` và `mocks/templateHandlers.test.ts`. Đăng ký trong `mocks/handlers.ts`. Dùng hợp đồng `features/documents/api/templatesApi.ts`, xem [TemplateController](../../../../document-service/src/main/java/com/example/documentservice/controller/TemplateController.java). Giữ các request mẫu dưới `/api/documents/templates` kể cả khi file-service có mặt. Không gọi `/api/files` để tạo hoặc sao chép mẫu.

| HTTP dưới `/api/documents/templates` | Hợp đồng cần kiểm tra |
| --- | --- |
| GET | Mảng `{docTypeId, templates: DocumentTemplate[]}[]`. Chỉ Admin có `includeInactive=true` mới thấy cả mẫu ngưng dùng. |
| POST ở đường dẫn gốc, PUT `/{id}` | Multipart `template` chứa chuỗi JSON `TemplateInput` và `file` tùy chọn. Tạo trả 201, sửa trả 200. Khi sửa, bỏ trường file để giữ tệp cũ. |
| PATCH `/{id}/status` | `{active: false}` để ngưng, `{active: true}` để dùng lại. |
| POST `/{id}/drafts` | Body rỗng. 201 trả `DocumentResponse` có `id` nguyên dương. `templatesApi.createDraft` chỉ trả ID cho UI. Mẫu biến mất trả 404, vừa ngưng dùng trả 409. |

- [ ] **Red** — Viết `groups active templates and restricts writes to admin`. Hai loại, một mẫu ngưng dùng, thử Manager và Employee tự gửi thêm/sửa/đổi trạng thái. Kiểm tra `expect(status).toBe(403)`, danh sách sau lỗi giống trước. Chạy `npm test -- templateHandlers`.
- [ ] **Green** — Đăng ký `createTemplateHandlers` theo mẫu `createDocumentHandlers` trước `GET /documents/:id`. Dùng `userFor` và danh mục hiện thời. Tách tệp gốc khỏi dữ liệu trả về. Tạo mới, sửa, ngưng và kích hoạt lại trong bộ nhớ. `resetMock()` khôi phục dữ liệu đầu, logout chỉ kết thúc phiên đăng nhập.
- [ ] **Kiểm chứng** — Chạy lại test với phiên hết hạn (401), JSON sai, loại ngưng dùng, tên trắng, tệp rỗng và thay tệp lỗi. Xác nhận lỗi giữ nguyên dữ liệu mẫu.

### 7.2 · Hoàn thiện màn hình Templates và tạo bản sao độc lập

**Tệp** — `features/documents/pages/TemplatesPage.tsx`, `components/TemplateDialog.tsx`, `api/templatesApi.ts`, `api/attachmentsApi.ts` trong cùng feature. Phần Mock dùng `mocks/templateHandlers.ts`, `mocks/documentHandlers.ts`, `mocks/documents.ts`. Test tại `mocks/templateHandlers.test.ts` và `features/documents/pages/DocumentSetup.test.tsx`.

- [ ] **Red** — Viết `copies defaults and attachment to two independent drafts`. Tạo hai bản từ cùng mẫu, thay tệp mẫu và chỉnh một bản. Kiểm tra `expect(first.id).not.toBe(second.id)`, tệp của hai bản có ID khác nhau, cùng nội dung ban đầu. Thử lại với mẫu đã ngưng và kiểm tra số văn bản không tăng. Chạy `npm test -- templateHandlers DocumentSetup`. Thêm ca không có tệp và ca sửa chỉ metadata, kiểm tra tệp cũ vẫn còn khi PUT không có phần `file`.
- [ ] **Green** — Dùng lại phần tạo draft FE-3 cho POST từ mẫu. Trong Mock, gán `createdBy` và phòng từ phiên, `docTypeId → documentTypeId`, `status: 'DRAFT'`, `version: 1`, thông tin tra cứu và lịch sử tạo. Với trường tổ chức riêng của Mock, đề xuất dùng tổ chức seed đang hoạt động `id=1` như FE-3, cho phép sửa sau. Khi thiếu dữ liệu bắt buộc, báo lỗi trước khi ghi.
- [ ] **Green** — Chuẩn bị tệp xong mới ghi draft, lịch sử, bản sao metadata và dữ liệu tải xuống vào `documentStore`. Nếu lỗi đọc tệp hoặc phiên/mẫu đã đổi, hủy thao tác. Chạy lại ca hai bản và xác minh tab Attachments mở đúng tệp của từng bản. Ở API thật, BE tự sao chép tệp. Bản sửa `5841c00` xử lý khóa lưu trữ thiếu phần mở rộng. FE không cần đọc khóa hoặc tải lại tệp để tạo draft. Vẫn kiểm tra định dạng tệp người dùng tải lên.
- [ ] **Red → Green** — Thêm ca `shows role controls and recovers from an unavailable catalog`. Xác nhận thất bại bằng `npm test -- DocumentSetup templateHandlers`. Hoàn thiện trạng thái đang tải, danh sách rỗng, danh mục thiếu, Retry, xác nhận ngưng, lỗi giữ form và focus trường sai đầu tiên. Chạy lại cùng lệnh.
- [ ] **Red → Green** — Dùng `npm test -- DocumentSetup templateHandlers` cho 413 khi vượt dung lượng, 415 khi nội dung hoặc loại tệp sai và 503 khi lưu hoặc sao chép thất bại. Hiện lỗi tiếng Anh đúng ngữ cảnh. Giữ dữ liệu form và tệp mẫu trước đó, không tạo draft dở dang, không điều hướng hay tự gửi lại. Với lỗi sao chép do MSW mô phỏng, kiểm tra cả số bản thảo, tệp và lịch sử giữ nguyên.
- [ ] **Rà soát** — Giữ `/templates` cho cả ba role, sắp nhóm theo loại. Chỉ Admin có New/Edit/Deactivate/Reactivate. Dùng `validateClientFile` hiện hành (tối đa 10 MiB), tên 1–255, trích yếu 1–2.000 ký tự sau trim, loại/độ khẩn/độ mật hoạt động, hướng `OUTGOING` hoặc `INTERNAL`. Kiểm tra multipart đúng tên trường và cập nhật thiếu tệp vẫn giữ tệp trước.

### 7.3 · Use template mở ngay Edit draft của FE-3

**Tệp** — Trong `features/documents/` dùng `pages/DocumentsPage.tsx`, `pages/TemplatesPage.tsx`, `pages/DocumentDetailPage.tsx`, `components/drafts/DocumentFormDialog.tsx` và `hooks/useDocumentMutation.ts`. Thống nhất validation với `mocks/documentHandlers.ts`. Test tại `pages/DocumentSetup.test.tsx`, `pages/DocumentDetailPage.test.tsx`, `components/drafts/DocumentFormDialog.test.tsx` và `mocks/documentHandlers.test.ts`.

- [ ] **Red** — Mở rộng ca Employee dùng mẫu để tạo bản thảo trong `pages/DocumentSetup.test.tsx`. Bấm Use hai lần, nhận ID 90. Kiểm tra `expect(drafts).toBe(1)` và `expect(await screen.findByRole('dialog', { name: 'Edit draft' })).toBeVisible()`. Xác nhận form có giá trị của bản vừa tải. Chạy `npm test -- DocumentSetup DocumentDetailPage DocumentFormDialog documentHandlers`.
- [ ] **Green** — Đặt liên kết `From template` cạnh Create draft ở Outgoing và Internal, đến `/templates`. Giữ mục Templates trong sidebar và Register incoming ở Incoming. Dùng `useDocumentMutation.run` khóa Use khi gửi. Sau 201 điều hướng đến `/documents/{id}` với `state: { editDraftId: id }`.
- [ ] **Green** — Tại `DocumentDetailView`, sau GET thành công, chỉ mở modal edit khi ID khớp, trạng thái DRAFT, đúng chủ sở hữu và `canEditDraft` cho phép. Tiêu thụ cờ một lần bằng điều hướng replace, bảo toàn query và state khác. Chạy lại test với StrictMode, đóng form, Back và URL chi tiết trực tiếp. Hủy form vẫn còn bản thảo đã tạo trong phiên. Kiểm tra F5 bằng dữ liệu lưu ở BE thử nghiệm hoặc HTTP giả lập giữ nguyên ID qua lần tải lại. Mock trong trình duyệt mất bản ghi mới khi tải lại, khi đó hiển thị lỗi tìm văn bản và tuyệt đối không POST lại.
- [ ] **Red → Green** — Thêm `round trips a 2000-character template summary`. Chạy lại nhóm test và xác nhận giới hạn cũ làm hỏng ca 1.001. Đồng bộ editor và validator Mock với `DocumentRequest` ở 2.000 cho bản thảo đi/nội bộ. Kiểm tra 1.000, 1.001, 2.000, 2.001 và chuỗi trắng. Quy tắc của form đăng ký văn bản đến do task FE-5 quản lý riêng. Chạy lại nhóm test.
- [ ] **Rà soát lỗi** — 404/409 khi dùng mẫu đã mất hoặc ngưng thì tải lại danh sách. Sau 201 chỉ Retry GET theo ID đã có. Nếu ID sai hoặc mất phản hồi POST, hướng dẫn kiểm tra Documents trước khi tạo lại. Kiểm tra số POST vẫn là 1 sau Retry, Back và đóng editor. Bỏ kết quả cũ khi đổi phiên.

### 7.4 · Nghiệm thu FE-7

- [ ] Chạy `npm test -- DocumentSetup templateHandlers DocumentFormDialog DocumentDetailPage DocumentsPage DocumentAttachmentsTab DocumentsRegression`. Xác nhận cả handler mặc định và test hợp đồng thật đều đạt.
- [ ] Trong Mock, Admin tạo mẫu `Holiday notice` thuộc `Notice` (ID 3), hướng Internal, độ khẩn 4, độ mật 7, đính kèm một tệp hợp lệ. Employee dùng mẫu, sửa trích yếu, lưu. Admin thay tệp và ngưng mẫu. Employee mở lại bản cũ và kiểm tra tệp gốc của lần tạo vẫn đọc được.
- [ ] Qua gateway, kiểm tra danh sách theo role, nhóm và danh mục. Trong test HTTP và trên dữ liệu thử được phép, kiểm tra multipart, tạo hai bản từ một mẫu, tải tệp từng bản sau khi thay tệp gốc, PUT chỉ metadata và POST tạo draft đúng một lần cho mỗi lần Use. Ghi rõ trường hợp chỉ chạy được qua test hợp đồng.

## 4. FE-8 · Cấu hình, chuyển lượt và theo dõi

### 8.1 · Áp dụng phương án A ở cả ba nơi hiển thị inbox

**Tệp** — `features/documents/api/documentWorkflowApi.ts`, `api/approvalInbox.ts`, `api/approvalInbox.test.ts`, `pages/PendingApprovalsPage.tsx`, `pages/DocumentsPage.tsx`, `pages/DocumentSetup.test.tsx`, `pages/DocumentsPage.test.tsx`, `features/dashboard/pages/DashboardPage.tsx` và `DashboardPage.test.tsx`.

- [ ] **Red** — Trong chế độ thật, mở Dashboard, Documents và cả hai URL `/approvals`, `/documents/pending-approvals`. Đếm riêng request đến `/documents/pending-approvals` và request quét `/documents?status=PENDING_PUBLICATION` do inbox phát ra. Kiểm tra `expect(inboxRequests).toHaveLength(0)`, `expect(screen.getByText('Pending approvals are not available yet.')).toBeVisible()`, ẩn số lượng, phân trang và Retry cho trạng thái này. Chạy `npm test -- approvalInbox DocumentSetup DashboardPage DocumentsPage`.
- [ ] **Green** — Dùng một kiểm tra khả dụng trong `api/documentWorkflowApi.ts` dựa trên `env.mockEnabled`. Chặn `pending(params, user, signal)` và `pendingCount(user, signal)` ở chế độ thật ngay tại API bằng lỗi định danh `ApprovalInboxUnavailableError`. Hiển thị thông báo tĩnh thay danh sách hoặc bộ đếm. Phân biệt role có quyền mở đường dẫn với khả năng tải dữ liệu. Trang giữ đường về, các thẻ còn lại và bộ lọc Documents vẫn làm việc.
- [ ] **Green** — Gỡ liên kết gọi `approvalInbox`, `managerTurns` khỏi luồng đang chạy. `readAllPages` tiếp tục phục vụ `approvalFlowsApi.choices`. Trong `api/approvalInbox.test.ts`, thay kỳ vọng quét nhiều trang bằng kiểm tra cả hai hàm bị chặn trước HTTP. Giữ ca trang thiếu, ID lặp và hủy request cho `readAllPages`. Đổi ca `lets a manager open an assigned cross-department review from the real response shape` sang mở trực tiếp `/documents/90` với dữ liệu BE giả lập để vẫn kiểm tra quyền khác phòng. Rà soát riêng tệp chưa được Git theo dõi trước khi dọn mã cũ.
- [ ] **Kiểm chứng** — Chạy lại nhóm test. Mock vẫn có danh sách, số 0 thật, lỗi mạng và Retry. API thật vẫn mở chi tiết, trình/duyệt theo quyền, cho phép người dùng chủ động chọn bộ lọc trạng thái trong Documents. Kiểm tra không có thẻ nào tự quét lại khi render.

### 8.2 · Cấu hình theo loại và sắp xếp cấp

**Tệp** — Tạo `mocks/approvalFlowHandlers.ts`, `mocks/approvalFlowHandlers.test.ts`. Dùng `mocks/handlers.ts`, `mocks/documents.ts`, `features/documents/api/approvalFlowsApi.ts`, `pages/ApprovalFlowsPage.tsx` và `pages/DocumentSetup.test.tsx`. [Hợp đồng BE-8](../../../../document-service/src/main/java/com/example/documentservice/controller/ApprovalFlowController.java).

- [ ] **Red** — Viết `persists reordered levels per document type`. Trong test MSW mặc định, bắt đầu với phòng 1 và user 11. Chuyển cấp 2 lên, lưu, mở lại. Kỳ vọng `expect(body).toEqual({ levels: [{ userId: 11 }, { departmentId: 1 }] })`. Trong `pages/DocumentSetup.test.tsx` dùng dữ liệu sẵn có, chuyển user 8 lên trước phòng 3 và xác minh thứ tự gửi trong PUT. Kiểm tra loại khác vẫn có thứ tự riêng. Chạy `npm test -- approvalFlowHandlers DocumentSetup`.
- [ ] **Green** — Đăng ký `createApprovalFlowHandlers`. GET `/api/documents/approval-flows/{docTypeId}` trả `{docTypeId, levels}` cho người đã đăng nhập. PUT thay toàn bộ danh sách theo thứ tự và trả cấu hình mới. DELETE sau xác nhận trả 204, lần GET sau trả `levels: []`. Chỉ Admin được ghi. Đặt cấu hình trong `documentStore` theo ID loại, khởi tạo rỗng để dùng được dữ liệu FE-4.
- [ ] **Green** — Ở `FlowEditor`, thêm Move up / Move down dạng nút `type="button"` có tên kèm số cấp, khóa hai biên và lúc đang gửi. Di chuyển cả lựa chọn, đánh số lại sau khi di chuyển/xóa, giữ focus hợp lý. Dùng `approvalFlowsApi.replace(type, levels, signal)` và `clear(type, signal)`. Hủy thay đổi khôi phục bản đọc gần nhất.
- [ ] **Red → Green** — Chạy nhóm test với 0/1/10/11 cấp, thiếu cả hai đích, truyền cả hai đích, ID sai, Employee, tài khoản khóa, phòng thiếu Manager và danh mục ngưng. Hiện lỗi tại đúng cấp, giữ thứ tự đang sửa, focus trường lỗi đầu tiên. PUT chấp nhận 1–10 cấp, mỗi cấp đúng một `departmentId` có Manager hoạt động hoặc `userId` của Manager/Admin hoạt động. Xóa hết dùng Clear flow có xác nhận. Kiểm tra 403 cho Manager/Employee ghi trực tiếp.
- [ ] **Red → Green** — Lưu cấu hình hợp lệ rồi khóa, xóa hoặc hạ quyền một tài khoản. Mở lại với GET vẫn chứa ID cũ. Giữ nguyên vị trí cấp đó, hiển thị ID và cảnh báo như `This approver is no longer available.` nếu đã tải đầy đủ lựa chọn. Yêu cầu thay hoặc bỏ cấp lỗi trước khi lưu. Phân biệt lỗi tải lựa chọn với tài khoản đã mất. Không tự xóa cấp hay chọn người đầu tiên.
- [ ] **Kiểm chứng** — Đổi loại A → B khi A đang tải, bỏ phản hồi A tới muộn. GET lỗi cho Retry và khóa lưu. PUT 400 giữ bản sửa, chỉ gắn lỗi tại cấp nếu xác định được. Lỗi 503 giữ cấu hình đã lưu. Chạy lại test và kiểm tra bàn phím. Admin có thể cấu hình một Manager vốn cũng là người soạn, việc kiểm tra theo chủ từng văn bản diễn ra tại 8.3.

### 8.3 · Trình văn bản theo cấu hình tại thời điểm gửi

**Tệp** — `features/documents/api/documentWorkflowApi.ts`, `components/workflow/SubmitForApprovalDialog.tsx`, `components/workflow/DocumentWorkflowActions.tsx`, `mocks/documentWorkflowHandlers.ts` và `mocks/documents.ts`. Test trong `mocks/documentWorkflowHandlers.test.ts`, `features/documents/pages/DocumentWorkflow.test.tsx` và `pages/DocumentSetup.test.tsx`. Đối chiếu [kiểm tra khi trình](../../../../document-service/src/main/java/com/example/documentservice/service/WorkflowService.java) với [kiểm tra khi lưu](../../../../document-service/src/main/java/com/example/documentservice/service/ApprovalFlowService.java).

| Trường hợp tại thời điểm Submit | Kết quả và cách xử lý |
| --- | --- |
| Cấp đích danh | Phải còn một Manager hoặc Admin đang hoạt động, có ID khác chủ văn bản. Kiểm tra cả cấp sau. |
| Cấp phòng | Phải có ít nhất một Manager hoạt động khác chủ văn bản trong phòng được chọn. Một Admin ngoài quy trình có thể xử lý thay sau khi trình nhưng không thay được điều kiện này. |
| Có cấp không còn ai duyệt được | 400. Giữ `DRAFT`, không tạo lượt, bản chụp hay lịch sử Submit. Hiện `An approval level has no eligible approver. Ask an Admin to update the approval flow.` nếu BE xác nhận nguyên nhân. Cho tải lại cấu hình. |
| Cấu hình đã bị xóa trước POST | BE cần `approverId` và có thể trả 400. Đọc lại cấu hình, nếu rỗng dùng quy tắc chưa cấu hình ở mục 1. Không tự chọn người hoặc gửi lại. |
| Loại hoặc trạng thái thay đổi | 409. Khóa thao tác cũ, đọc lại chi tiết và cấu hình theo loại mới trước khi người dùng xác nhận lại. |
| Lỗi account-service hoặc lỗi tải cấu hình | 503 hoặc lỗi mạng. Hiện lỗi dịch vụ, cho thử lại lần đọc. Không coi lỗi như danh sách rỗng. Nếu chưa biết POST thành công hay chưa, đọc lại chi tiết trước. |

- [ ] **Red** — Viết `submits configured drafts without manual reviewer and freezes the ordered levels`. Kiểm tra `expect(submitted).toMatchObject({ approvalStep: 1, reviewerDepartmentId: 1 })`, chỉ một lần ghi, `version` tăng một trong Mock. Thay hoặc xóa cấu hình sau khi trình rồi xác minh bản chụp vẫn giữ thứ tự cũ. Ở 8.4, duyệt cấp đầu để kiểm tra người nhận lượt tiếp theo. Chạy `npm test -- documentWorkflowHandlers DocumentWorkflow DocumentSetup`.
- [ ] **Green** — Cho `submissionOptions(id, documentTypeId, signal)` đọc `approvalFlowsApi.get` ở cả hai chế độ. Nếu có cấp, hiện thông báo dùng quy trình cấu hình và bỏ bộ chọn người. Nếu GET lỗi, khóa Submit và cho thử lại. Chỉ gọi `reviewers` khi Mock nhận `levels: []`. Ở chế độ thật giữ hướng dẫn như bảng mục 1.
- [ ] **Green** — Mock gửi `version: doc.version`, API thật chỉ gửi `{}` khi có cấu hình. MSW kiểm tra chủ sở hữu, hướng, trạng thái, phiên bản và người duyệt hợp lệ ở mọi cấp trước khi ghi. Sau đó sao chép sâu vào `Map<number, ApprovalLevel[]>` theo ID văn bản, tách khỏi cấu hình loại, bắt đầu ở cấp 1 và ghi một sự kiện Submit.
- [ ] **Red → Green** — Thêm `rejects a draft if a later step has no other active approver`. Lần lượt thử cấp 2 là chủ văn bản, người bị khóa, bị xóa, bị hạ quyền và phòng chỉ còn chủ văn bản là Manager. So sánh trước/sau cả version, lịch sử và inbox khi lỗi. Bổ sung Manager thứ hai rồi trình lại, chỉ người kia được Approve. Chạy lại nhóm test ở trên.
- [ ] **Green** — Dùng kết quả POST làm chuẩn cho lượt thực tế. FE của người trình không gọi danh sách tài khoản Admin để kiểm tra thay BE. Với 400 thiếu chi tiết, hiển thị lỗi chung và cho đọc lại thay vì đoán cấp sai. Giữ dialog khi có thể sửa lỗi, khóa gửi lặp và phân biệt 400, 409, 503 theo bảng.
- [ ] **Kiểm chứng** — Thử loại có 1/10 cấp, chưa cấu hình, bị thay hoặc gỡ khi dialog đang mở, người khác trình hộ, phản hồi trễ và bấm hai lần. Không gửi lại POST tự động. Khi đã trình thành công, thay cấu hình chỉ ảnh hưởng lần trình sau. Nếu người giữ lượt mất quyền sau đó, kiểm tra Admin xử lý thay trên chi tiết ở 8.5. Chạy lại nhóm test.

### 8.4 · Chuyển lượt, trả về soạn lại và công bố

**Tệp** — `mocks/documentWorkflowHandlers.ts`, `mocks/documents.ts`, `features/documents/permissions.ts`, `api/documentWorkflowApi.ts` và `components/workflow/DocumentWorkflowActions.tsx`. Test tại `mocks/documentWorkflowHandlers.test.ts`, `features/documents/permissions.test.ts`, `api/documentBackend.test.ts` và `pages/DocumentWorkflow.test.tsx`. [Quy tắc chuyển trạng thái](../../../../document-service/src/main/java/com/example/documentservice/service/WorkflowService.java). Kiểm tra nhánh hiển thị trong `pages/DocumentDetailPage.tsx` và thêm ca ở `pages/DocumentDetailPage.test.tsx`.

| Tác vụ khi có cấu hình | Kết quả Mock | Phản hồi dự kiến từ BE |
| --- | --- | --- |
| Trình | `PENDING_APPROVAL`, cấp 1 | `PENDING_PUBLICATION`, có đích duyệt và `approvalStep=1` |
| Duyệt cấp giữa | Vẫn chờ duyệt, tăng cấp, thay đích | `PENDING_PUBLICATION`, cấp và đích mới |
| Duyệt cấp cuối, gồm cấu hình chỉ có một cấp | `PUBLISHED`, cấp số một lần, xóa lượt | `PUBLISHED` và số BE cấp |
| Từ chối có lý do | `DRAFT`, xóa lượt và bản chụp | `DRAFT`, người tạo có thể sửa |
| Trình lại | Dùng cấu hình hiện hành, bắt đầu từ cấp 1 | Đọc cấp từ phản hồi mới |

- [ ] **Red** — Viết `advances one level and publishes only on the final approval`. Luồng 3 cấp phải cho `expect(steps).toEqual([1, 2, 3, undefined])` sau trình và ba lần duyệt. Kiểm tra cấp số một lần, đúng người, lịch sử và xóa lượt. Chạy `npm test -- documentWorkflowHandlers DocumentWorkflow permissions documentBackend`.
- [ ] **Green** — Xử lý nhánh có bản chụp trước bảng trạng thái mặc định. Chỉ gán một trong `reviewerId`, `reviewerDepartmentId`. Xóa tên và đích cũ khi đổi lượt. Chặn tự duyệt, sai lượt, nhảy cấp và hành động Publish sớm. Chỉ cấp số sau khi kiểm tra ký hiệu loại. Ghi lịch sử approve rồi publish ở cấp cuối. Mỗi lệnh Mock thành công tăng phiên bản một lần.
- [ ] **Red → Green** — Kiểm thử từ chối ở cấp 2, bắt buộc lý do, kiểm tra `expect(rejected.status).toBe('DRAFT')`, chỉnh sửa và trình lại từ cấp 1. Hai quyết định cùng phiên bản chỉ có một thành công. Lỗi 403/404/409 khóa thao tác cũ. Với 204, đọc lại chi tiết, Retry chỉ lặp GET. Giữ thông báo khi người vừa duyệt mất quyền đọc.
- [ ] **Red → Green** — Tạo dữ liệu cũ `direction: 'INCOMING'`, `incoming: null` trên wire, không có `doc.incoming` ở FE. Ở DRAFT, chờ duyệt và chờ công bố, chặn lần lượt Submit, Approve và Publish bằng `direction` ở UI và MSW. Kiểm tra 409 khi gửi trực tiếp với người đủ quyền. Loại khỏi inbox và bộ đếm. Vẫn cho Reject khi đang chờ đúng lượt hoặc Admin xử lý thay, Recall khi đã công bố và đủ quyền. Bản có thông tin đăng ký tiếp tục dùng `IncomingTaskActions`. Chạy thêm `npm test -- DocumentDetailPage IncomingProcessing`.
- [ ] **Kiểm chứng** — Chạy lại nhóm test với cấu hình một cấp và ba cấp. Ở Mock chưa cấu hình, giữ `READY_TO_PUBLISH` và `REJECTED` của FE-4. Ở API thật chưa cấu hình, nếu có văn bản đã trình, Approve xóa đích nhưng giữ `PENDING_PUBLICATION` để Publish riêng. Chỉ hiện Publish cho Admin hoặc Manager phòng ban hành khi không còn đích và hướng phù hợp. Khi cấp cuối đã tự công bố, bỏ nút Publish.

### 8.5 · Phân quyền và danh sách theo lượt trong Mock

**Tệp** — `app/router/access.ts`, `features/documents/permissions.ts`, `mocks/documentWorkflowHandlers.ts`, `mocks/documentHandlers.ts`, `features/documents/pages/PendingApprovalsPage.tsx`. Test tại `app/App.test.tsx`, `features/documents/permissions.test.ts`, `mocks/documentWorkflowHandlers.test.ts`, `features/documents/pages/DocumentWorkflow.test.tsx` và `features/dashboard/pages/DashboardPage.test.tsx`.

- [ ] **Red** — Thử Employee chủ sở hữu, Manager cấp 1, Manager cấp 2 khác phòng, Manager cùng phòng nhưng sai người, Admin được chỉ định và Admin chỉ có quyền xử lý thay. Kiểm tra quyền trên chi tiết cho cả hai trường hợp Admin. Sau lần duyệt đầu, `expect([first.pendingCount, second.pendingCount]).toEqual([0, 1])` trong bộ dữ liệu cô lập. Chạy `npm test -- permissions documentWorkflowHandlers DocumentWorkflow DashboardPage App.test`.
- [ ] **Green** — Xét riêng quyền xem, lượt được giao, quyền xử lý thay và quyền thu hồi. Với Manager dùng `holdsManagerTurn(user, doc)`. Với cấp chỉ định Admin, đối chiếu ID để nhận diện người giữ lượt, cho phép Admin khác xử lý thay từ chi tiết. Giữ chặn tự Approve. Cho Manager khác phòng đang giữ lượt xem chi tiết theo cấu hình. Không suy ra quyền sửa, thu hồi hoặc phân công từ quyền đó. Áp dụng đồng nhất trong UI và MSW.
- [ ] **Green** — Giữ hai route, thẻ và bộ đếm inbox cho Manager. Employee và Admin chưa được mở inbox, vẫn kiểm tra URL trực tiếp và handler Mock. Nếu sau này duyệt đề xuất mở inbox Mock cho Admin đích danh, phải cập nhật đồng thời hai route, `canUseApprovalInbox`, liên kết quay lại và handler. Khi đó chỉ đếm lượt khớp ID, tuyệt đối không tính mọi lượt có thể xử lý thay. Quyết định A ở 8.1 vẫn áp dụng cho API thật.
- [ ] **Kiểm chứng** — Mock lọc lượt hợp lệ, tính `pendingCount` trước bộ lọc, tính `totalElements` sau bộ lọc rồi phân trang 10/20/50. Danh sách, Dashboard và Documents phải thống nhất sau đổi tài khoản hoặc chuyển lượt. Giữ URL khi quay về, tự về trang cuối hợp lệ nếu dòng cuối biến mất. Rà soát `dossierHandlers` và `outgoingDocumentHandlers` vì cùng gọi `canViewDocument`. Chạy lại nhóm test kèm `dossierHandlers outgoingDocumentHandlers`.

### 8.6 · Hiện cấp hiện tại trong chi tiết ở cả hai chế độ

**Tệp** — `features/documents/pages/DocumentDetailPage.tsx`, `api/documentWire.ts`, `components/workflow/DocumentWorkflowActions.tsx`. Test tại `pages/DocumentDetailPage.test.tsx`, `pages/DocumentSetup.test.tsx` và `api/documentBackend.test.ts`.

- [ ] **Red** — Trả chi tiết cấp 2 có `currentApproverDepartmentId` hoặc `currentApproverId`. Kiểm tra `expect(await screen.findByText('Approval level 2')).toBeVisible()`, thông tin đích và quyền Approve/Reject. Chạy `npm test -- DocumentDetailPage DocumentSetup documentBackend DocumentWorkflow`.
- [ ] **Green** — Trong Information, hiện cấp khi có lượt hợp lệ. Dùng tên sẵn có hoặc `User #11` / `Department #2` khi thiếu nhãn. Lấy phòng giữ lượt từ `reviewerDepartmentId`. Chỉ hiện số cấp hiện tại vì cấu hình Admin có thể đã khác bản chụp. Tránh gọi API quản lý tài khoản từ màn hình của Employee.
- [ ] **Kiểm chứng** — Duyệt cấp giữa cập nhật cấp ngay cả khi status giữ nguyên. Từ chối/công bố xóa chỉ báo và thông tin người cũ. Thử mở trực tiếp qua URL ở chế độ thật khi inbox chưa khả dụng. Chạy lại nhóm test.

### 8.7 · Recall và công bố lại theo US23

**Tệp** — Trong `features/documents/` dùng `permissions.ts`, `types.ts`, `api/documentWire.ts`, `api/documentWorkflowApi.ts`, `pages/DocumentDetailPage.tsx`, `components/workflow/DocumentWorkflowActions.tsx`, `components/workflow/WorkflowReasonDialog.tsx` và `components/workflow/DocumentHistoryTab.tsx`. Sửa Mock tại `mocks/documentWorkflowHandlers.ts`. Đối chiếu [DocumentResponse](../../../../document-service/src/main/java/com/example/documentservice/dto/DocumentResponse.java), [HistoryResponse](../../../../document-service/src/main/java/com/example/documentservice/dto/HistoryResponse.java) và [ReasonRequest](../../../../document-service/src/main/java/com/example/documentservice/dto/ReasonRequest.java).

- [ ] **Red** — Mở rộng `permissions.test.ts`, `api/documentBackend.test.ts`, `pages/DocumentWorkflow.test.tsx` và `mocks/documentWorkflowHandlers.test.ts`. Thay kỳ vọng cũ `RECALLED` và giữ số bằng `expect(recalled).toMatchObject({ status: 'DRAFT', revoked: true })`, số và ngày ban hành hiện tại trống. Chạy `npm test -- permissions documentBackend DocumentWorkflow documentWorkflowHandlers`.
- [ ] **Green** — Hiện `Recall document` chỉ ở PUBLISHED cho Admin mọi phòng hoặc Manager phòng ban hành. Chặn Employee kể cả chủ văn bản và Manager phòng khác kể cả từng duyệt. Yêu cầu lý do có nội dung, tối đa 1.000 ký tự. Giữ POST `/api/documents/{id}/revoke` với `{ reason }` cho API thật. Mock dùng `/api/documents/{id}/workflow/transition` với `{ action: 'recall', reason, version }`.
- [ ] **Green** — Ánh xạ `revoked`, `issueDate` và `docNumber → documentNumber` từ phản hồi mới. Xóa giá trị cũ khi BE trả null. Hiện Draft kèm dấu hiệu `Recalled` khi cờ bật. Mock chuyển về DRAFT, xóa số và ngày, tăng version một lần. Giữ khả năng đọc dữ liệu lịch sử cũ. Không tạo trạng thái RECALLED mới.
- [ ] **Red → Green** — Cho sự kiện REVOKE có cả `comment` và `docNumberSnapshot`. Sửa `fromDocumentHistory` và giao diện để giữ lý do cùng số cũ thay vì chỉ lấy giá trị đầu tiên. Kiểm tra người thu hồi không phải chủ có thể mất quyền GET sau khi về Draft. Khi đó giữ thông báo thành công, khóa thao tác cũ và có đường về Documents.
- [ ] **Kiểm chứng** — Thử lý do trắng, 1.000/1.001 ký tự, 403/404/409, hai lần bấm và lỗi khi tải lại. Chủ văn bản đi/nội bộ sửa, trình và công bố lại. Kỳ vọng số mới khác số cũ, có ngày ban hành mới theo BE, `revoked=false`, History còn lý do và số cũ. Chạy lại nhóm test cùng `npm test -- DocumentDetailPage outgoingDocumentHandlers DocumentsRegression`.

## 5. Nghiệm thu kết hợp và bàn giao

### Kịch bản A · Demo Mock trong một tab

Chạy hai dòng sau trong PowerShell tại `front-end/`. Đổi người bằng đăng xuất/đăng nhập trong cùng tab, vì tải lại toàn trang sẽ khởi tạo lại kho Mock.

```powershell
$env:VITE_ENABLE_MOCKS = 'true'
npm run dev
```

| Bước | Người thao tác | Kết quả cần quan sát |
| --- | --- | --- |
| 1 | `admin` tạo hoặc dùng lại mẫu Holiday notice. Cấu hình Notice với `[{departmentId: 1}, {userId: 11}]`. | Danh sách hiện đúng thứ tự, lưu lại vẫn đọc được hai cấp. |
| 2 | `employee` dùng mẫu, sửa và lưu, sau đó trình. | Một ID mới, tệp riêng, cấp 1 thuộc phòng 1. |
| 3 | `staff07` (user 11, phòng 2) rồi `manager` (phòng 1) kiểm tra inbox. | Chỉ manager có lượt của văn bản này. Sau khi manager duyệt, lượt chuyển sang staff07. |
| 4 | `admin` đổi thứ tự quy trình của Notice khi văn bản đang ở cấp 2. | Chi tiết cũ vẫn ở cấp 2, vẫn giao cho staff07. |
| 5 | `staff07` từ chối có lý do. `employee` sửa rồi trình lại. | Văn bản về Draft, lưu lý do. Lần trình mới bắt đầu ở cấp 1 theo cấu hình vừa đổi. |
| 6 | `staff07` duyệt rồi `manager` duyệt cấp cuối. | Một số văn bản, trạng thái Published, lịch sử đúng thứ tự, cả hai inbox đã bỏ văn bản. | Ghi lại số và ngày ban hành trước khi thu hồi.
| 7 | `staff07` kiểm tra quyền, `admin` thực hiện Recall và nhập lý do. | Manager khác phòng không có Recall. Chủ văn bản thấy Draft, cờ Recalled, không còn số và ngày hiện hành. History ghi lý do và số cũ. |
| 8 | `employee` sửa, trình lại, `staff07` và `manager` lần lượt duyệt. | Được cấp số mới, cờ thu hồi tắt. Thử lại Recall bằng Manager phòng ban hành trong ca riêng. |
| 9 | `admin` ngưng mẫu. `employee` kiểm tra lại. | Mẫu biến mất khỏi danh sách sử dụng, văn bản cũ và tệp của nó vẫn xem được theo quyền. |

**Ca độc lập** — Dùng dữ liệu thử riêng, để cấp đầu hợp lệ và khóa người ở cấp 2 sau khi lưu quy trình. Trình phải thất bại ngay, không tạo lượt ở cấp 1. Admin sửa cấp 2, chủ văn bản tải lại và tự bấm Submit. Kiểm tra đúng một lần trình thành công.

### Kịch bản B · Kiểm tra API thật

Dừng Vite của kịch bản A. Khởi động lại tại `front-end/` và mở một phiên trình duyệt sạch.

```powershell
$env:VITE_ENABLE_MOCKS = 'false'
npm run dev
```

- [ ] Hoàn thành đối chiếu M0 trước khi kết luận về runtime. Xác nhận request qua gateway và ứng dụng không khởi động MSW. Với tài khoản hợp lệ, kiểm tra GET templates, GET approval-flows theo một loại có thật và GET chi tiết được xem. Tách lỗi 401/403 khỏi trạng thái danh sách rỗng.
- [ ] Với Manager, kiểm tra dashboard, nút trong Documents và truy cập thẳng Pending approvals cùng báo chưa khả dụng. Trong Network, xác minh số lần gọi API inbox và quét trang để đếm đều bằng 0. Mở văn bản được giao qua Documents để kiểm tra hiển thị cấp và quyền.
- [ ] Với test HTTP được chặn, chạy 201 → GET chi tiết → Edit, PUT thay thứ tự, trình → duyệt cấp 1 → từ chối ở cấp 2 → trình lại → duyệt cấp 1 → duyệt cấp 2. Kiểm tra `expect(publishRequests).toHaveLength(0)` vì BE tự công bố tại cấp cuối. Kiểm tra khi BE trả 503, giao diện báo lỗi và không chuyển sang Mock.
- [ ] Kiểm tra 400 do cấp sau không còn người hợp lệ, 409 khi trạng thái đổi và lỗi tệp ở 7.2. Trên dữ liệu thử được phép, xác minh Admin và Manager phòng ban hành thu hồi được, History giữ số cũ, công bố lại lấy số mới. Tách ca bị mất quyền GET sau thu hồi khỏi ca POST thất bại.
- [ ] Ghi kết quả từng phần theo ba cột **Mock trong trình duyệt**, **hợp đồng BE qua test** và **gateway thật**. Đánh dấu phần chưa chạy kèm lý do. Nghiệm thu đầy đủ inbox thật chờ điều kiện mục 6.

### Đối chiếu 14 tiêu chí Trello

| FE-7 · US17 | Mục | FE-8 · US30 | Mục |
| --- | --- | --- | --- |
| Chọn mẫu theo loại | 7.1–7.3 | Admin cấu hình theo loại | 8.2 |
| Vào ngay màn hình chỉnh sửa | 7.3 | Thêm, sắp xếp, bỏ cấp, chọn người/phòng | 8.2 |
| Danh sách, thêm, sửa, ngưng dùng | 7.1–7.2 | Lỗi cấu hình rõ tại cấp | 8.2–8.3 |
| Tên, loại, thuộc tính mặc định, tệp | 7.1–7.2 | Inbox đúng lượt | 8.1, 8.5, 6 |
| Menu và nút theo role | 7.1–7.3 | Cấp hiện tại trong chi tiết | 8.6 |
| Rỗng, đang tải, lỗi | 7.2–7.3 | Menu và nút theo role | 8.2, 8.4–8.5, 8.7 |
| Mock trước, tích hợp BE-7 | M0–M1, 7.4, B | Mock trước, tích hợp BE-8 | M0–M1, 8.1–8.7, B |

### Kiểm tra cuối từng task lớn

- [ ] Tại `front-end/` chạy `npm run check` với cấu hình test mặc định của dự án. Yêu cầu lint, định dạng, toàn bộ Vitest và production build thành công. Ghi riêng cảnh báo build. Mốc trước triển khai ngày 15/12 là 52 tệp, 284 test đạt, có cảnh báo dung lượng chunk.
- [ ] Tại gốc chạy `node .gitnexus/run.cjs detect-changes --scope all --repo docs` và `git diff --check -- front-end`. Kiểm tra riêng tệp mới bằng `git status --short -- front-end`. Chạy lại nếu kết quả graph trả `partial: true` hoặc `truncated: true`. Đối chiếu các luồng nêu ở mục 1 với thay đổi đã có trước đó.
- [ ] Kiểm tra giao diện ở desktop và màn hình hẹp, bàn phím, Escape, focus sau đóng modal, lỗi đọc được qua `role="alert"`, trạng thái tải qua `role="status"`. Chạy lại tạo trắng, tiếp nhận, danh sách, chi tiết, tệp, lịch sử, dashboard và điều hướng quay lại.

## 6. Điều kiện mở Pending approvals thật sau này

Phụ thuộc phía BE là API trả về **lượt của tài khoản đăng nhập**. Hợp đồng cần thống nhất trước khi mở lại ở FE có thể là endpoint riêng hoặc bộ lọc phía server trên danh sách văn bản. Đây là yêu cầu tích hợp dự kiến cho đợt tiếp theo.

- Server xác định lượt theo người hoặc phòng của Manager trước khi phân trang, tách quyền can thiệp của Admin khỏi lượt đích danh. Loại văn bản hướng `INCOMING` và văn bản đã duyệt xong đang chờ công bố.
- Thống nhất `page` từ 0, `size` 10/20/50, hướng, loại, `content`, `totalElements` sau lọc, `totalPages` và tổng lượt chưa lọc `pendingCount` hoặc API đếm tương đương.
- Viết test hợp đồng cho 0 lượt, nhiều trang, sai người, đổi lượt, mất quyền, lỗi mạng và tổng sau lọc. Sau khi xác minh bằng hai tài khoản thật trên dữ liệu được phép, nối `pending` và `pendingCount`, bật cùng lúc ba nơi hiển thị và chạy lại mục 5.

**Mốc bàn giao** — FE-7 hoàn tất khi tạo từ mẫu, mở Edit draft, lưu và đọc lại bản sao tệp qua các ca tương ứng. FE-8 bàn giao riêng phần Mock và phần API đã xác minh, gồm kiểm tra mọi cấp lúc trình, chuyển lượt, Recall và công bố lại. Theo dõi inbox thật đến khi đạt mục 6. Ghi riêng phần bị chặn do phiên bản runtime hoặc thiếu dữ liệu thử. [FE-5](2026-12-15-fe05-incoming-permissions.md) có tiêu chí và lịch nghiệm thu riêng.
