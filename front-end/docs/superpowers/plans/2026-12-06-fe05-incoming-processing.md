# FE-05 · Công văn đến và giao xử lý

**Goal.** Một Manager tiếp nhận công văn đã đến phòng, đăng ký rồi giao cho một Employee trong phòng. Employee mở đúng việc của mình, nhận xử lý và ghi kết quả. Manager theo dõi được cùng công văn qua cả bốn trạng thái.

**Architecture.** Dùng danh sách và đường dẫn chi tiết công văn hiện có. Tách nghiệp vụ tiếp nhận vào `features/documents/components/incoming/` và một adapter API cho BE-5. Dùng cùng một ID công văn xuyên suốt danh sách, chi tiết, hộp việc và lịch sử. Hộp việc có bố cục riêng theo Figma.

**Tech Stack.** React, TypeScript, React Router, các primitive giao diện của dự án, Vitest, Testing Library và MSW. Khi thực thi dùng `executing-plans`, làm từng nhóm theo chu trình test đỏ → triển khai → test xanh.

**Spec.** [Figma FE-05](https://www.figma.com/design/kVX6TOLZVEBuFI6cCVNHPO?node-id=2-1583) · [Prototype Manager](https://www.figma.com/proto/kVX6TOLZVEBuFI6cCVNHPO?node-id=2-82&starting-point-node-id=2%3A82) · [Prototype Employee](https://www.figma.com/proto/kVX6TOLZVEBuFI6cCVNHPO?node-id=2-867&starting-point-node-id=2%3A867). Đối chiếu working tree tại HEAD `9106d71`, gồm cả refactor thư mục component đang ở working tree. Nhánh triển khai FE-05 cần có refactor này.

## Luồng nghiệm thu theo Figma

| Bước | Người thao tác và điểm vào | Dữ liệu, nút và kết quả |
| --- | --- | --- |
| 1. Đăng ký | Manager của phòng phụ trách, Documents → Incoming → **+ Register incoming**. Frame `2:82 → 2:214 → 2:414` | Form hiển thị phòng và người đăng ký chỉ đọc. Nhập số hiệu gốc, chọn cơ quan gửi, ngày nhận, hạn xử lý có giờ, trích yếu, loại văn bản, độ khẩn, độ mật và chọn tệp nguồn. Các trường mang dấu * theo Figma là bắt buộc. **Register document** mở chi tiết `NEW` với thông báo đã đăng ký, người đăng ký và tệp đã lưu. Quay lại danh sách thấy dòng New (`19:686`). Có thể giao sau. |
| 2. Giao xử lý | Manager cùng phòng mở chi tiết `NEW`, chọn **Assign for processing**. Frame `2:524 → 2:670 → 2:774` | Chọn một Employee đang hoạt động trong phòng, nhập hướng dẫn, kiểm tra hạn được điền từ lúc đăng ký. **Assign document** lưu người giao/nhận, hạn hiệu lực và sự kiện giao việc. Chi tiết và danh sách hiện `ASSIGNED` (`10:574`). Công văn xuất hiện trong My tasks của người được giao. |
| 3. Nhận việc | Employee được giao vào **My tasks → Open task**. Frame `2:867 → 2:967 → 2:1053` | Xem số hiệu gốc, người giao, hướng dẫn, hạn và tệp nguồn. Mở việc chỉ là thao tác đọc. **Accept task** mới chuyển `ASSIGNED → PROCESSING`. Khi quay lại My tasks, dòng vừa nhận hiện Processing (`19:752`). |
| 4. Hoàn thành | Chính Employee đó mở việc `PROCESSING`, chọn **Complete task**. Frame `2:1139 → 2:1252` | Nhập **Processing result** bắt buộc. **Cancel** giữ nguyên trạng thái. **Save and complete** lưu kết quả cùng sự kiện và chuyển `COMPLETED`. Có thể đọc lại từ My tasks (`19:828`) và từ chi tiết của Manager. Lịch sử hiển thị đủ bốn sự kiện, mới nhất trước. |

**Phạm vi quyền.** Manager thao tác theo phòng của phiên đăng nhập. Employee thao tác theo ID người được giao. Admin giữ phạm vi đọc tài liệu hiện có, không được cấp lệnh FE-05 chỉ vì có quyền quản trị. Người ngoài phạm vi không đọc được hướng dẫn, tệp, kết quả hay lịch sử qua URL trực tiếp. Sidebar hiện tại cho cả Manager và Employee vào `/tasks`, Figma Manager cũng có mục này. Giữ quyền vào route của staff, chỉ tải hộp việc FE-05 và bật nút nhận/hoàn thành theo quyền Employee. Với Manager thuần, giữ hành vi route hiện có cho đến khi có nghiệp vụ My tasks riêng. Pending approvals của Manager tiếp tục đếm những bản thảo đang chờ người đó duyệt. Cả bốn bước FE-05 đều không tự trình duyệt hay công bố văn bản.

## Global Constraints

- Incoming, Outgoing, Internal dùng đúng một `DocumentsTable`, cùng thứ tự **Summary · Document type · Responsible department · Issuing organization · Status · Actions**. Badge **Overdue** đặt cạnh trạng thái trong ô Status, có chữ để nhận biết. Giữ click dòng, link trích yếu, phân trang và action sửa/xóa hợp lệ cho dữ liệu cũ. Hạn, người nhận và nút giao nằm ở chi tiết.
- Nút chính của Manager tại Incoming là **+ Register incoming**. Đăng ký ghi nhận tài liệu đã nhận từ bên ngoài. Outgoing/Internal tiếp tục dùng hành vi tạo bản nháp hiện có. Với role khác tại Incoming, giữ các thao tác bản nháp đang được phép trên dữ liệu cũ, ẩn lệnh đăng ký/giao. Quyền tạo bản nháp cũ của role khác không bị thay đổi bởi quyền FE-05.
- Hộp My tasks theo Figma có Document/original number, Assigned by, Due date, Status, Action, bộ lọc trạng thái và phân trang. Mọi trạng thái đều đọc lại được. Hạn của công văn là một giá trị hiệu lực dùng chung. Kết quả hoàn thành là văn bản, Figma không yêu cầu tải tệp kết quả hay Manager duyệt kết quả.
- Giữ nội dung UI tiếng Anh như prototype, layout tối và các primitive hiện có. Hỗ trợ bàn phím, focus vào lỗi đầu tiên, khôi phục focus sau dialog, thông báo kết quả bằng status/alert. Số bản ghi, kích thước trang và tên người trong mock là dữ liệu minh họa.

## Đối chiếu code và khoảng trống

Các đường dẫn FE dưới đây tính từ `front-end/src/`.

| Code hiện tại | Việc cần làm cho FE-05 |
| --- | --- |
| `app/router/AppRouter.tsx` đưa cả ba tab vào `DocumentsPage(direction)`; `/documents/:id` mở `DocumentDetailPage`. `/tasks` đang rơi vào `Workspace`. `app/router/access.ts` và sidebar dùng chung cấu hình role. | Giữ route danh sách và chi tiết. Gắn hộp việc Employee vào đúng nhánh `/tasks`. Giữ `/documents/pending-approvals` riêng và ưu tiên nhánh này trước điều kiện chung của Documents. |
| `DocumentsPage.tsx` tải `documentsApi.list`, kiểm tra query `status` theo `documentStatuses`, chuẩn hóa URL và lấy số chờ duyệt theo Manager. `DocumentsTable.tsx` gọi `DocumentStatusBadge`, kiểm tra `canEditDraft`. Badge còn được dùng trong chi tiết hồ sơ. | Mở rộng trạng thái hiển thị và query có phạm vi. Danh sách Incoming cho phép cả trạng thái xử lý mới và trạng thái cũ thực sự còn trong dữ liệu. Outgoing/Internal dùng bộ lọc hiện tại. Bộ lọc Overdue only chỉ xuất hiện ở Incoming. |
| `features/documents/types.ts` có `DocumentSummary extends DraftInput`, `status: string`, `assigneeIds`; chi tiết có `version`. `permissions.ts` hỗ trợ xem, sửa draft và FE-04. `DocumentDetailPage` xử lý backlink về Pending approvals và gọi `workflow/DocumentWorkflowActions`. | Tạo kiểu nhập đăng ký riêng, mô hình thông tin xử lý và quy tắc hành động theo role/phòng/người/trạng thái. Chỉ gắn vùng giao việc và Assignment history khi có dữ liệu FE-05. Backlink từ My tasks giữ bộ lọc/trang, deep link xác định quyền từ dữ liệu server. |
| `api/documentsApi.ts` tạo draft qua POST /documents. `document-service/openapi.yaml` có CRUD, history, attachments; Java `DocumentStatus` có DRAFT, PENDING_PUBLICATION, PUBLISHED. Migration V2 mô tả `incomingNumber` là số đến; DTO có `sender` và `receivedDate`. | Chưa thấy contract cho bốn chuyển trạng thái FE-05 trong checkout. Phân biệt số hiệu của bên gửi và số vào sổ của bên nhận. Dùng lookup cơ quan gửi theo ID hiển thị tên. Xác nhận ánh xạ `documentTypeId/docTypeId`, timezone và các trường chi tiết với BE-5. |
| `organizationApi.listActive`, category lookup và `attachmentsApi.validateClientFile` đã có. Java `AttachmentService.upload` gọi `requireEditableDraft`. Danh sách tài khoản `/api/accounts` có chặn ADMIN trong `AccountAccessInterceptor`. | Tái dùng dropdown và validate tệp của FE, xác nhận Manager thực sự gọi được lookup trên staging. BE-5 cần hỗ trợ đăng ký kèm tệp và cung cấp danh sách Employee theo phòng có phân quyền. Không dùng danh sách reviewer hoặc API quản trị để chọn người xử lý. |

**Impact đã khảo sát.** GitNexus upstream trả UNKNOWN với `DocumentsTable`, `DocumentsPage`, `DocumentDetailPage`, `DocumentStatusBadge`, `AppRouter`; LOW với `canViewDocument`. Index chậm một commit. Đã kiểm tra trực tiếp quan hệ AppRouter → trang danh sách/chi tiết, DocumentsPage → bảng, bảng/chi tiết công văn/chi tiết hồ sơ → badge. Các luồng cần giữ gồm đổi bộ lọc, mở công văn, quay lại inbox FE-04 và khóa thao tác sau chuyển trạng thái. Chạy lại impact trên checkout thực thi trước khi sửa symbol, báo HIGH/CRITICAL nếu có.

## Hợp đồng dữ liệu cần chốt với BE-5

Tên dưới đây là **phép toán của adapter FE đề xuất**. URL, method và DTO truyền trên mạng phải lấy từ OpenAPI BE-5 khi bàn giao.

| Phép toán | Input tối thiểu | Kết quả FE cần |
| --- | --- | --- |
| `register` | Số hiệu gốc, sender ID, ngày nhận, hạn, trích yếu, ba phân loại, tệp nếu chọn. Server lấy user/phòng từ session. | ID dùng được ở list và detail, NEW, version, người đăng ký, thời điểm và trạng thái lưu tệp. |
| `listAssignees`, `assign` | Scope công văn/phòng; lệnh giao gồm document ID, employee ID, hướng dẫn, hạn, version. | Danh sách Employee hợp lệ; sau khi giao trả ASSIGNED, assignee và hạn hiệu lực. |
| `listMyTasks`, đọc chi tiết | Filter, page, size; server lấy người hiện tại. | Tổng số sau lọc, ID công văn, thông tin hiển thị, trạng thái và hạn. Chi tiết gồm hướng dẫn và tệp theo quyền. |
| `accept`, `complete` | Document ID, version; complete có kết quả đã trim. | Trạng thái/version mới và thời điểm. Nếu API trả 204, chỉ tải lại dữ liệu đọc sau xác nhận thành công. |
| Đọc list, history, tệp | Hướng, bộ lọc trạng thái/quá hạn, ID và phân trang theo contract. | Danh sách được lọc trên server trước phân trang; history có action, actor, timestamp, người nhận/hạn/hướng dẫn hoặc kết quả tương ứng. |

- Yêu cầu dấu hiệu phân biệt bản ghi đã đăng ký (ví dụ metadata xử lý hoặc trường phân loại do BE cam kết). Chỉ `direction=INCOMING` chưa đủ để nhận diện FE-05 vì hiện đã có Incoming là DRAFT/PUBLISHED. Khi cùng tồn tại, endpoint danh sách phải có tổng và phân trang thống nhất. Tránh nối hai trang kết quả độc lập ở client. Gặp trạng thái lạ thì hiển thị fallback, ẩn mutation.
- Chốt upload nguyên tử hoặc giao thức hai bước có cách phục hồi. Nếu đăng ký thành công nhưng upload lỗi, giữ ID đã nhận, báo chính xác phần lỗi và chỉ retry phần tệp; tránh gửi register lần hai. Làm rõ ở BE-5 việc bắt buộc tệp, số lượng, định dạng và giới hạn. Figma có nút chọn tệp và ví dụ PDF, nhãn Attachment không có dấu *. Cho mock dùng một tệp tùy chọn và validator hiện có cho tới khi contract xác nhận.
- Hạn trong mock có cả ngày và giờ. Dùng giả định giờ nghiệp vụ Việt Nam cho mock, serialize thời điểm có offset, giữ ngày nhận dạng lịch. `overdue = now > dueAt` khi công văn đã đăng ký và ở NEW, ASSIGNED hoặc PROCESSING. Đúng thời điểm hạn chưa quá hạn, COMPLETED không mang cảnh báo đang trễ. Nếu BE trả cờ overdue thì ưu tiên cờ server cho lọc, đếm và hiển thị. Xác nhận với BE cách cập nhật hạn lúc giao, tính quá hạn, xử lý trùng số và xung đột version.

## Các bước thực thi và test sau từng nhóm

Đường dẫn tương đối dưới đây nằm trong `src/features/documents/` trừ nơi ghi rõ. Chạy lệnh npm từ `front-end/`.

### 1. Contract, trạng thái, quyền và mock chạy được

- [ ] Ghi mapping BE-5 vào `front-end/docs/api/documents-contract.md`, đánh dấu rõ trường đã xác nhận và giả định cho mock. Bổ sung kiểu dữ liệu tại `types.ts`, quy tắc kiểm tra quyền ở `permissions.ts`, adapter `api/incomingDocumentsApi.ts`. Lệnh ghi dùng API client và xử lý lỗi hiện có.
- [ ] Viết test đỏ trong `permissions.test.ts` và `src/mocks/incomingDocumentHandlers.test.ts` cho bốn chuyển trạng thái, sai phòng, sai người nhận, vai trò Admin, version cũ và hoàn thành thiếu kết quả. Viết test adapter cho payload, phân trang, ngày/giờ và lỗi upload đã tạo được ID.
- [ ] Bổ sung handler vào `src/mocks/incomingDocumentHandlers.ts`, đăng ký cùng handler hiện có. Dùng chung kho công văn, reset và nguồn ID trong `src/mocks/documents.ts`; cập nhật handler list/detail để cùng một ID có thể đọc lại từ cả hai role. Ưu tiên route tĩnh trước matcher `:id`. Seed công văn mới, đã giao, đang xử lý quá hạn, đã hoàn thành và giữ dữ liệu FE-03/04 để test tương thích. Mutation thành công cập nhật trạng thái, người nhận và lịch sử cùng nhau.
- [ ] Chạy `npm test -- src/features/documents/permissions.test.ts src/features/documents/api src/mocks`. Kiểm tra request ghi thứ hai cùng version chỉ tạo một chuyển trạng thái và một sự kiện.

### 2. Danh sách Incoming trên bảng dùng chung

- [ ] Viết test đỏ ở `pages/DocumentsPage.test.tsx` cho cùng sáu header ở cả ba tab, role thấy đúng CTA, badge New/Assigned/Processing/Completed, badge Overdue đi cùng Processing, filter/status/quá hạn qua URL, số lượng và quay về trang đầu khi đổi filter.
- [ ] Sửa `pages/DocumentsPage.tsx`, `components/DocumentsTable.tsx`, `components/DocumentStatusBadge.tsx` cùng kiểu query/API list. Bổ sung badge quá hạn vào ô Status. Chuyển tab loại bỏ filter chỉ hợp lệ cho Incoming. Không hiển thị icon sửa/xóa bản nháp trên công văn đã đăng ký. Giữ Pending approvals và cách tính pendingCount của FE-04.
- [ ] Chạy `npm test -- DocumentsPage DocumentsRegression DocumentStatusBadge DossierDetailPage`. So thử frame `2:82` và `2:1487`. Kiểm tra bản nháp cũ vẫn mở và thao tác theo quyền, trạng thái lạ vẫn đọc an toàn.

### 3. Manager đăng ký và xem công văn NEW

- [ ] Viết test đỏ cho đường đi từ Incoming → form → chi tiết → danh sách. Kiểm tra các trường bắt buộc, lỗi dropdown/tệp, giữ giá trị khi server báo lỗi, double-click chỉ ghi một lần và hủy form trước khi gửi.
- [ ] Tạo `components/incoming/RegisterIncomingDialog.tsx`. Tái dùng lookup đang active, primitive dialog, field và file validator. Phòng/Manager hiển thị từ người đăng nhập. Submit thành công mở `/documents/:id`, hiển thị thông báo, số hiệu gốc, cơ quan gửi, ngày nhận, hạn, phân loại, người đăng ký và tệp. Quay lại Incoming thấy NEW trước khi giao. Bảo đảm modal đăng ký không rơi vào nhánh render `DocumentFormDialog` hiện tại.
- [ ] Dùng vùng riêng trong `pages/DocumentDetailPage.tsx` cho bản ghi FE-05. Giữ tab Information, Attachments và Assignment history theo frame `2:414`. Tệp sau đăng ký xem/tải theo quyền. Hạn chế action quản lý bản nháp từ tab tệp hiện có.
- [ ] Chạy `npm test -- RegisterIncomingDialog DocumentsPage DocumentDetailPage DocumentFormDialog`. So form `2:214` và danh sách sau đăng ký `19:686`.

### 4. Manager giao việc và đọc lịch sử

- [ ] Tạo `components/incoming/AssignIncomingDialog.tsx` và `IncomingAssignmentHistory.tsx` cùng test. Kiểm tra NEW đúng phòng mới thấy CTA; dropdown chỉ có Employee hợp lệ; không cho lưu khi thiếu người, hạn hoặc hướng dẫn. Khi không có Employee, hiển thị trạng thái trống và cho quay lại chi tiết.
- [ ] Nối **Assign document** đến adapter, dùng version mới nhất. Lưu thành công thì cập nhật chi tiết, danh sách, lịch sử và hộp việc. Cho hiển thị người giao, người nhận, hạn hiệu lực và hướng dẫn. Ở ASSIGNED, CTA giao một lần đã hoàn tất. Lấy actor và thời gian từ server. Lịch sử hiển thị mới nhất trước, xác định thứ tự bằng sequence/ID do BE quy định khi trùng thời điểm.
- [ ] Chạy `npm test -- AssignIncomingDialog IncomingAssignmentHistory DocumentDetailPage DocumentWorkflow`. So `2:524`, `2:670`, `2:774`. Kiểm tra Manager phòng khác, ID người nhận giả mạo và hai cửa sổ cùng giao một bản ghi.

### 5. Employee nhận việc và hoàn thành

- [ ] Tạo `pages/MyTasksPage.tsx` và test, nối router ở `src/app/router/AppRouter.tsx`. Dùng query server theo phiên người dùng, giữ filter/page trong URL và khi trở về từ chi tiết. Thêm trạng thái loading, rỗng, lỗi có Retry. Đổi tài khoản hoặc mất quyền phải xóa dữ liệu hộp việc trước đó.
- [ ] Tạo `components/incoming/IncomingTaskActions.tsx`, `CompleteIncomingTaskDialog.tsx`. **Open task** mở đúng ID và giữ trạng thái. **Accept task** chỉ xuất hiện ở ASSIGNED của chính Employee. **Complete task** chỉ xuất hiện ở PROCESSING. Ghi kết quả trim qua **Save and complete**, khóa nút khi đang gửi; COMPLETED chỉ đọc và vẫn xuất hiện khi lọc hoàn thành. Từ chi tiết hiển thị đúng backlink My tasks, giữ backlink Pending approvals cho FE-04.
- [ ] Với 403/404, đóng hoặc vô hiệu hóa action và bỏ dữ liệu không còn được phép xem. Với 409, báo công văn đã thay đổi, tải lại trước khi cho thao tác tiếp. Nếu server đã xác nhận ghi nhưng lần đọc lại lỗi, chỉ retry đọc. Không tự gửi lại lệnh ghi khi mất kết nối chưa rõ kết quả.
- [ ] Chạy `npm test -- MyTasksPage IncomingTaskActions CompleteIncomingTaskDialog IncomingAssignmentHistory DocumentWorkflow Sidebar`. Dùng hai Employee để kiểm tra truy cập nhầm việc qua link, double-click nhận, Cancel hoàn thành, nhập toàn khoảng trắng và đọc lại kết quả sau refresh.

### 6. Nối API thật, bàn giao FS-5 và nghiệm thu

- [ ] **Mốc mock.** Chạy test tích hợp mới `pages/IncomingProcessing.test.tsx` qua router thật + MSW. Cùng một ID: Manager đăng ký → quay lại list NEW → giao → Employee mở My tasks → nhận → hoàn thành → Manager đọc kết quả. Kiểm tra bốn sự kiện đúng actor, đúng thứ tự, đúng hạn. Đóng băng đồng hồ để test trước hạn, đúng hạn, quá hạn, sau hoàn thành. Kiểm tra Pending approvals không tự tăng qua bất kỳ bước nào.
- [ ] **Mốc BE-5.** Nối contract đã bàn giao bằng adapter. Test thực tế dropdown cơ quan/Employee với tài khoản Manager, request scope phía server, cấp ID, lưu tệp, phân trang, 403/409 và lịch sử sau tải lại. Kiểm tra gateway trả đúng document-service vì `/documents` hiện có cảnh báo có thể trỏ sang OCR. Chỉ đánh dấu mục này khi có API thật và đã tắt runtime mock trên staging.
- [ ] **Mốc FS-5.** Tab/menu Outgoing đã tồn tại. Khi có UI bàn giao, kiểm tra đường vào Outgoing từ Documents, thay nội dung đích cần tích hợp theo bàn giao, giữ một điểm vào và smoke test quay lại Incoming/Internal. Tránh dựng một luồng phát hành thứ hai bên trong FE-05. Nếu FS-5 chưa bàn giao, ghi “chờ tích hợp FS-5” riêng.
- [ ] **Nghiệm thu staging.** Dùng một Manager và một Employee cùng phòng, thêm một tài khoản ngoài phạm vi cho ca từ chối. Đăng ký ví dụ số hiệu `123/SGDĐT-VP`, ghi lại ID, xem tệp, thực hiện đủ bốn bước trên hai phiên. Đăng nhập lại để xác nhận dữ liệu bền vững. So sáu cột của ba tab, lọc Overdue only, kiểm tra nút/menu theo role và liên kết hồ sơ. Lưu ID, kết quả từng bước và phụ thuộc còn mở. Các mốc lịch sử trên thẻ không được dùng làm bằng chứng đã nghiệm thu.
- [ ] **Kiểm tra cuối.** Chạy `npm test -- src/features/documents src/mocks`, rồi `npm run check` (ở checkout hiện tại đặt `VITE_ENABLE_MOCKS=false` cho riêng tiến trình kiểm tra). Từ gốc chạy `node .gitnexus/run.cjs detect-changes --scope all --repo docs`. Tách diff FE-05 khỏi refactor sẵn có. Chỉ chốt FE-05 hoàn tất khi luồng staging, cảnh báo quá hạn, role/menu và đầu vào Outgoing đã được kiểm chứng.

## Review Focus

1. Mở detail qua link cũ, đổi tab hoặc đổi user không đưa dữ liệu FE-03/04 vào luồng xử lý mới.
2. Bốn bước ghi đúng một lần, giữ cùng ID. Khi có lỗi sau một lần ghi thành công, người dùng có thể phục hồi mà không tạo bản sao.
3. Danh sách, hộp việc và lịch sử đồng nhất sau refresh; hạn hiệu lực và badge Overdue có cùng ý nghĩa khi lọc, đếm và phân trang.
4. Phạm vi theo phòng, người được giao và trạng thái có kiểm tra ở cả UI và API. Quyền xem tệp theo cùng công văn.
5. Quy trình kết thúc khi Employee lưu kết quả. Một công văn trả lời chính thức, nếu cần, là tài liệu khác đi theo luồng trình duyệt/phát hành hiện có.
