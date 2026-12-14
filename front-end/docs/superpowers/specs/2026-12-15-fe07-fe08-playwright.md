# FE-7 và FE-8 · Kiểm thử giao diện bằng Playwright

Ngày 15/12/2026 · [Kế hoạch triển khai](../plans/2026-12-14-fe07-fe08-independent-modes.md)

**Goal** — Kiểm tra tạo bản thảo từ mẫu, duyệt nhiều cấp và thu hồi theo vai trò. Phân biệt lỗi giao diện, sai hợp đồng HTTP và khác biệt giữa source với dịch vụ đang chạy.

**Architecture** — Đăng nhập bằng hồ sơ Chrome tạm. Chạy ứng dụng thật trên `http://localhost:5173`. Chạy MSW riêng bằng Vite trên cổng khác. Giữ một tab Mock qua các lần đăng xuất và đăng nhập.

**Tech Stack** — Playwright CLI, Chrome, Vite, MSW, Vitest và React Testing Library.

**Spec** — Các ca sau đối chiếu US17, US30 và phần thu hồi của US23. Mỗi dòng ghi bước làm và tiêu chí đạt, kết quả ghi riêng theo môi trường.

**Global Constraints** — Không sửa BE, không triển khai FE-5, không thay đổi dữ liệu đang sử dụng. Chỉ ghi lên dịch vụ local khi được phép, dùng nhãn QA duy nhất và loại chưa có cấu hình. Ghi nhận và khôi phục cấu hình. Mẫu đã tạo chỉ có thể ngưng. Công bố có thể để lại số và lịch sử.

**Review Focus** — Quyền trên từng nút và URL, số lần gửi, tính độc lập của tệp, lượt hiện tại, khả năng thử lại và truy cập bàn phím.

## Chuẩn bị và chạy lại

1. Từ `front-end/`, kiểm tra cờ dev trên server do người thử cung cấp. Dùng `playwright-cli -s=qa-real open http://localhost:5173 --browser=chrome`. Dùng tài khoản seed theo hướng dẫn chạy dev. Không ghi mật khẩu hay token vào bằng chứng.
2. Dùng PowerShell riêng, chạy `$env:VITE_ENABLE_MOCKS='true'` rồi `npm run dev -- --host 127.0.0.1 --port 5199 --strictPort`. Mở bằng `playwright-cli -s=qa-mock open http://127.0.0.1:5199 --browser=chrome`. Không tải lại trang khi chuyển giữa admin, employee, manager và staff07.
3. Dùng `snapshot` trước khi thao tác. Kiểm tra thông báo, URL, trạng thái, lượt duyệt, tab Attachments và Status history. Chạy ca ghi với mẫu Internal loại Notice, phòng 1 và người dùng 11 trong Mock. Dùng PDF thử không chứa dữ liệu cá nhân. Tách các lỗi HTTP mô phỏng khỏi kết quả dịch vụ thật.
4. Chạy `npm run check`. Kiểm tra bổ sung bằng `npm test -- DocumentSetup DocumentWorkflow templateHandlers approvalFlowHandlers documentBackend approvalInbox permissions`. Từ gốc repo, chạy `node .gitnexus/run.cjs detect-changes --scope all --repo docs`.
5. Kiểm tra lại dữ liệu sau dọn dẹp. Đóng phiên Chrome và dừng riêng Vite dành cho Mock. Giữ nguyên các dịch vụ có sẵn.

## Ma trận 32 ca

| Mã | Vai trò | Thao tác | Kết quả mong đợi |
| --- | --- | --- | --- |
| 7.01 | Ba vai trò | Mở Templates, Outgoing, Internal và Incoming. | Templates có trong menu. From template có ở Outgoing và Internal, không có ở Incoming. |
| 7.02 | Admin | Mở New template, gửi form trống rồi nhập toàn dấu cách. | Không gửi POST, focus trường đầu lỗi, hiển thị lỗi. Escape trả focus về nút mở. |
| 7.03 | Admin | Kiểm tra danh mục và giới hạn. Nhập tên 256 ký tự và trích yếu 2.001 ký tự. | Chỉ có Outgoing và Internal, loại, độ khẩn, độ mật đang dùng. Giới hạn 255 và 2.000 ký tự. |
| 7.04 | Admin | Chọn tệp rỗng, tệp sai định dạng và tệp lớn hơn 10 MiB. | Thông báo đúng lỗi, focus tệp, giữ các trường. Không gửi yêu cầu lưu. |
| 7.05 | Admin | Tạo mẫu Internal kèm PDF, mẫu Outgoing không tệp thuộc loại khác. | Có hai nhóm, đúng tên, hướng, trích yếu và tệp. Lưu một lần mỗi mẫu. |
| 7.06 | Admin | Sửa tên và trích yếu, bỏ trống tệp. Thay tệp sau khi đã có hai bản thảo. | Lưu metadata giữ tệp cũ. Thay tệp chỉ ảnh hưởng các bản tạo sau đó. |
| 7.07 | Employee, Manager | Xem danh sách trước và sau khi ngưng mẫu. Mở bằng liên kết trực tiếp. | Không có New, Edit, Deactivate hoặc Reactivate. Mẫu ngưng không được dùng. |
| 7.08 | Employee | Nhấp đúp Use template. Kiểm tra editor, thay trích yếu, lưu và mở Attachments. | Một POST, đúng bản thảo của người dùng, điền sẵn đúng giá trị, lưu thành công, tệp đọc được. |
| 7.09 | Employee | Tạo bản thứ hai từ mẫu, hủy editor, Back và Forward. Đọc lại hai bản sau khi Admin đổi tệp. | ID và tệp độc lập. Hủy vẫn giữ bản thảo. Editor không tự mở lại, không phát sinh POST thêm. |
| 7.10 | Admin | Hủy xác nhận ngưng, sau đó ngưng, kích hoạt lại rồi ngưng mẫu thử. | Hủy giữ nguyên, đúng nút theo trạng thái, không mất bản đã tạo. |
| 7.11 | Admin | Cho GET danh mục hoặc danh sách lỗi, thử lại. Thử lưu khi phản hồi 413, 415 hoặc 503. | Có Retry, không nhầm lỗi với danh sách trống, khôi phục được. Lỗi lưu giữ form. |
| 7.12 | Employee | Mô phỏng 404/409 và mất phản hồi tạo. Cho POST thành công rồi GET lỗi và Retry. | Danh sách được làm mới nếu mẫu mất. Nhắc kiểm tra Documents khi chưa rõ kết quả. Retry chỉ đọc lại. |
| 8.01 | Ba vai trò | Mở menu và /admin/approval-flows trực tiếp. | Chỉ Admin thấy menu và cấu hình được. Hai vai trò còn lại nhận Access denied. |
| 8.02 | Admin | Chọn loại, kiểm tra lựa chọn cấp và chuyển nhanh sang loại khác. | Hiển thị đúng cấu hình theo loại. Chỉ chọn được Manager, Admin hoạt động hoặc phòng có Manager. Phản hồi chậm không ghi đè. |
| 8.03 | Admin | Thêm cấp trống, lưu, bổ sung tới 10 cấp, xóa một cấp và hủy thay đổi. | Báo lỗi đúng cấp và focus. Tối đa 10 cấp, đánh số lại, Discard khôi phục cấu hình. |
| 8.04 | Admin | Thêm một phòng và một người, đổi thứ tự lên xuống. Lưu và mở lại. | Khóa hai biên. Thứ tự sau lưu chính xác, loại khác không thay đổi. |
| 8.05 | Admin | Hủy Clear flow, sau đó xác nhận trên cấu hình thử. | Hủy không xóa, xác nhận trả về danh sách rỗng và GET lại vẫn rỗng. |
| 8.06 | Admin | Mô phỏng GET lỗi, đích không còn hiệu lực hoặc PUT 400/409/503. | GET lỗi không cho lưu. Giữ cấp lỗi, hiển thị ID, yêu cầu thay, giữ bản sửa nếu PUT lỗi. |
| 8.07 | Chủ văn bản | Trình khi chưa có cấu hình hoặc GET cấu hình lỗi. | Mock cho chọn reviewer hợp lệ. API thật hướng dẫn cấu hình và khóa trình khi chưa có cấp. GET lỗi có Retry. |
| 8.08 | Chủ văn bản | Trình bản có hai cấp, nhấp đúp, kiểm tra chi tiết và lịch sử. | Không chọn thủ công. Một lần trình, hiện cấp 1 và phòng hoặc người nhận. Không còn Edit draft. |
| 8.09 | Manager | So sánh Dashboard, Documents, /approvals và /documents/pending-approvals ở chế độ thật. | Cả bốn nơi báo Pending approvals are not available yet. Không số 0 giả, không gọi inbox hay quét PENDING_PUBLICATION. |
| 8.10 | Manager, Employee, Admin | So sánh inbox giữa hai Manager, lọc loại, hướng và kích thước trang. Quay về từ chi tiết. Truy cập bằng vai trò khác. | Mock chỉ đếm đúng lượt. Tổng trước lọc, kết quả sau lọc, giữ URL khi quay lại. Admin và Employee không có inbox. |
| 8.11 | Hai người duyệt | Duyệt cấp đầu rồi mở chi tiết ở tài khoản giữ cấp sau. | Đổi đích và cấp, chưa cấp số. Người cũ mất nút duyệt. Người mới mở được dù khác phòng. |
| 8.12 | Admin, người duyệt | Đổi thứ tự cấu hình khi đang ở cấp 2, từ chối với lý do trắng rồi hợp lệ. Chủ sửa và trình lại. | Giữ lượt cũ tới khi từ chối. Trở về Draft, có lý do. Lần trình sau bắt đầu cấp 1 theo thứ tự mới. |
| 8.13 | Người duyệt cuối | Duyệt cấp cuối với cấu hình một cấp và nhiều cấp. | Tự Published, có số và ngày, không còn đích, không cần gọi publish riêng. Lịch sử có cả duyệt và công bố. |
| 8.14 | Admin, Manager | Kiểm tra người soạn tự duyệt, Admin xử lý thay, cấp sau thiếu reviewer. | Chặn tự Approve, Admin có thể xử lý thay người khác. Cấp không hợp lệ không tạo lượt hay tăng phiên bản. |
| 8.15 | Ba vai trò | Mở bản Published, so sánh nút Recall. Gửi lý do trống rồi hợp lệ, xem lịch sử. | Admin và Manager phòng ban hành được thu hồi. Draft có Recalled, số và ngày hiện hành được gỡ, lịch sử giữ lý do và số cũ. |
| 8.16 | Chủ và người duyệt | Trình lại bản đã thu hồi và duyệt hết cấp. | Có số mới, bỏ cờ Recalled, lịch sử vẫn giữ số cũ. |
| 8.17 | Người duyệt | Mô phỏng xung đột, POST trả 204, GET sau duyệt hoặc thu hồi trả 403/404. Thử lại. | Khóa thao tác cũ, không ghi trùng. Giữ xác nhận đã xử lý và đường quay về. |
| 8.18 | Người duyệt | Kiểm tra INCOMING cũ thiếu thông tin đăng ký tại các trạng thái. | Chặn Submit, Approve, Publish và loại khỏi inbox. Reject hoặc Recall vẫn đúng quyền. Không sửa FE-5. |
| C.01 | Giao diện | Kiểm tra form, danh sách, chi tiết, hộp thoại ở 1.920 và 390 px, Tab, Escape và focus. | Các thao tác chính dùng được, không tràn ngang toàn trang, không mất tiêu điểm khi đóng. |
| C.02 | Nguồn dữ liệu | Theo dõi request, console, lỗi tải và phiên khi chuyển vai trò trong cùng môi trường. | Hai chế độ độc lập. Không chuyển nguồn khi lỗi, không dùng dữ liệu của tài khoản trước. |

## Kiểm tra bổ sung sau lượt chạy đầu

- [x] C.02 · Trong `config/env.test.ts`, kiểm tra chế độ dev Mock với gateway được đặt sẵn. URL của Axios và MSW phải trùng nhau và nằm ngoài proxy `/api` của Vite, kể cả khi worker ngừng bắt request. Xác nhận test đỏ, cập nhật `config/env.ts` và `mocks/handlers.ts`, chạy lại và kiểm tra URL trong Chrome. Giữ nguyên đường dẫn tương đối của BE và cấu hình server đang chạy.
- [x] 8.05 · Trong `DocumentSetup.test.tsx`, kiểm tra nội dung xác nhận xóa cấu hình cho hai chế độ. Xác nhận test đỏ, sửa `FlowEditor` trong `ApprovalFlowsPage.tsx` rồi chạy lại. Chế độ thật cần cấu hình mới để trình, Mock cho chọn người duyệt.
- [x] C.01 · Sau POST thành công và GET lỗi, mở lại bằng Retry document. Khi đóng editor, nút Retry đã biến mất. Kiểm tra focus về tiêu đề trong `DocumentSetup.test.tsx`. Thêm điểm nhận focus dự phòng cho `DocumentFormDialog` ở `DocumentDetailPage.tsx` và kiểm tra cả Edit draft mở thủ công.
- [x] C.01 · Tại 390 × 850, thêm hai cấp và cuộn xuống cuối. So sánh `boundingBox()` của Discard changes và Open AI Assistant. Sau khi xác nhận hai nút chồng nhau, bổ sung khoảng cuộn cuối trang `ApprovalFlowsPage.tsx` và đo lại.
- [x] 8.10 · Tạo 11 bản Mock chờ phòng 1. Với 10 dòng mỗi trang ở 1.920 × 1.010, kiểm tra điểm giữa nút Next page khi cuộn cuối trang. Nếu AI Assistant che nút, tăng khoảng cuộn của `PendingApprovalsList`, thử chuyển trang, quay lại từ chi tiết và đổi thành 20 dòng.

## Biên bản thực thi

**29 ca đạt, 2 ca đạt một phần, 1 lỗi tích hợp.** Kết quả phản ánh các bước đã chạy theo cột môi trường. Một ca đạt trên Mock hoặc phản hồi mô phỏng chỉ xác nhận hành vi FE trong môi trường đó.

- **BE** dùng Chrome riêng trên `localhost:5173`, gọi gateway local. Các ca validation chỉ kiểm tra trước khi gửi.
- **Mock** dùng Chrome riêng trên `127.0.0.1:5199` và MSW. Mỗi lần tải lại trang sẽ khởi tạo lại kho dữ liệu thử.
- **Mô phỏng** dùng Playwright chặn request ở trình duyệt của FE chế độ thật. Các ca Manager dùng phiên riêng với phản hồi danh tính và dữ liệu giả lập. Các lỗi ghi thử không chuyển tiếp tới BE.
- **Vitest** kiểm tra bổ sung những giá trị không quan sát trực tiếp được từ màn hình, gồm số phiên bản, danh sách sau lọc và số lần gửi.

| Mã | Kết quả | Môi trường | Quan sát sau khi kiểm tra lại |
| --- | --- | --- | --- |
| 7.01 | Đạt | BE + Mock | Admin và Employee trên BE, Manager trên Mock. Số liên kết From template ở Incoming, Outgoing và Internal lần lượt là 0, 1 và 1. |
| 7.02 | Đạt | BE | Form trống hoặc chỉ có dấu cách đưa focus về Name. Escape trả về New template. Không có POST. |
| 7.03 | Đạt | BE | Hai hướng soạn, ba loại, ba độ khẩn, hai độ mật. Trình duyệt giới hạn tên 255 và trích yếu 2.000 ký tự. |
| 7.04 | Đạt | BE | PDF rỗng, TXT và PDF 10 MiB + 1 byte bị chặn trước khi gửi. Form giữ tên và focus vào tệp. |
| 7.05 | Đạt | BE + Mock | Hai POST 201 trên BE. Mẫu #1 loại Thông báo kèm PDF, #2 loại Công văn không tệp, đúng nhóm và hướng. |
| 7.06 | Đạt | BE + Mock | PUT 200 giữ tệp khi chỉ sửa metadata. Sau thay tệp, cả hai bản cũ giữ PDF gốc, bản mới nhận PDF thay thế. Đã đối chiếu SHA-256. |
| 7.07 | Đạt | BE + Mock | Employee thật và Manager Mock chỉ có Use template trên mẫu hoạt động. Sau khi ngưng, danh sách Employee thật rỗng. |
| 7.08 | Đạt | BE + Mock | Nhấp đúp chỉ tạo một POST 201 mỗi bản. Editor điền sẵn trích yếu, lưu PUT 200. Preview có iframe và tải được PDF. |
| 7.09 | Đạt | BE + Mock | Hai ID riêng, tệp #1 và #2 riêng. Hủy bản #2, Back rồi Forward chỉ phát sinh GET. Bản thảo và tệp còn nguyên. |
| 7.10 | Đạt | BE + Mock | Cancel giữ mẫu. Ngưng, kích hoạt lại rồi ngưng thành công. Kiểm tra cuối cho thấy hai mẫu đều Inactive. |
| 7.11 | Đạt | Mô phỏng | GET 503 có Retry templates rồi tải lại được. POST 413, 415, 503 hiển thị lỗi tương ứng và giữ form. |
| 7.12 | Đạt | Mô phỏng | 404 và 409 làm mới danh sách một lần. Mất phản hồi nhắc kiểm tra Documents. Khi tạo thành công rồi GET lỗi, Retry chỉ gọi GET lần hai. |
| 8.01 | Đạt | BE + Mock | Admin vào được cấu hình. Employee thật và Manager Mock truy cập trực tiếp nhận 403, không thấy menu. |
| 8.02 | Đạt | BE + mô phỏng | BE trả phòng Ban Giám hiệu, Manager #2 và Admin #1. Khi đổi nhanh loại 1 sang 3, phản hồi chậm loại 1 không ghi đè lựa chọn. |
| 8.03 | Đạt | BE | Bỏ trống báo lỗi tại level-0. Add level bị khóa ở 10 cấp. Xóa còn 9, Discard trở về 0. |
| 8.04 | Đạt | BE + Mock | Đảo thứ tự thành phòng #1 rồi Admin #1. PUT 200, đọc lại đúng thứ tự sau khi chuyển loại. Hai nút ở biên bị khóa. |
| 8.05 | Đạt | BE + Mock | Cancel giữ cấu hình. DELETE 204 và GET lại rỗng. Hộp xác nhận sau sửa mô tả đúng cách trình ở từng chế độ. |
| 8.06 | Đạt | Mô phỏng | GET 503 không hiện Save. Đích user:9876 có cảnh báo và ID. PUT 400, 409, 503 giữ lựa chọn thay thế và báo nguyên nhân. |
| 8.07 | Đạt | BE + Mock + mô phỏng | BE thật khóa Submit và hướng dẫn liên hệ Admin. Mock cho Employee chọn Manager #2. GET lỗi có Retry approval flow. |
| 8.08 | Đạt | BE + Mock | Nhấp đúp chỉ gửi một POST submit. Cấp 1 là phòng #1, Edit draft biến mất, lịch sử ghi Submitted for approval. |
| 8.09 | Một phần | Mô phỏng | Manager seed thật trả 401. Trên FE chế độ thật với HTTP giả lập, cả bốn vị trí hiện đúng một thông báo, không có 0 pending, không gọi inbox hay quét PENDING_PUBLICATION. |
| 8.10 | Đạt | Mock + BE | Manager thứ nhất thấy 11, người khác thấy 0. Hai trang 10 và 1 dòng, đổi cỡ 20 thấy 11. Lọc Outgoing còn 0 nhưng tổng vẫn 11. Back giữ trang. Admin và Employee thật bị chặn vào inbox. |
| 8.11 | Đạt | Mock + BE | Manager phòng #1 mất Approve sau khi chuyển cấp. Manager phòng khác nhận được lượt qua inbox. BE thật chuyển đích từ phòng sang Admin, chưa cấp số. |
| 8.12 | Đạt | BE + Mock | Đổi cấu hình không đổi lượt hiện tại. Reject chặn lý do trắng, đưa về Draft khi hợp lệ. Chủ xem được lý do, sửa rồi trình lại theo thứ tự mới. Có lưu ý quyền đọc bên dưới. |
| 8.13 | Đạt | BE + Mock | BE thật tự công bố sau hai cấp, cấp số 1/2026/TB ngày 15/12/2026. Lịch sử có Approved và Published. Mock kiểm tra cả một và hai cấp. |
| 8.14 | Đạt | Mock + BE + mô phỏng | Manager tự soạn không có Approve. Cấp sau chỉ có người soạn làm Submit trả 400 và giữ Draft. Vitest kiểm tra phiên bản. Admin thật đã xử lý thay phòng #1. |
| 8.15 | Lỗi tích hợp | BE + Mock | Admin thật bị từ chối POST /documents/1/revoke với 403. Employee không thấy Recall. Trên Mock, Admin và Manager phòng ban hành đều thu hồi được, gỡ số và ngày, giữ lý do cùng số cũ. |
| 8.16 | Một phần | Mock | Mock trình lại sau thu hồi, cấp số 2/2026/TB, bỏ Recalled và giữ 1/2026/TB trong lịch sử. Chưa thể trình lại bản thật do 8.15. |
| 8.17 | Đạt | Mô phỏng | 409 khóa Approve, yêu cầu Reload document. Sau 204, GET 403 hoặc 404 giữ xác nhận và đường quay về. Retry không tăng số POST. |
| 8.18 | Đạt | Mô phỏng + Vitest | INCOMING cũ ở Draft, Pending có hoặc không có đích và Published không hiện Submit, Approve hay Publish. Reject và Recall đúng quyền. Vitest kiểm tra loại khỏi inbox. |
| C.01 | Đạt | Chrome | Ở 390 px không tràn ngang toàn trang. Bảng cuộn ngang bên trong. Đã sửa và đo lại vùng nút cuối trang. Sau Retry rồi Escape, focus về tiêu đề. Mở thủ công trả focus về Edit draft. |
| C.02 | Đạt | Chrome + Vitest | Sau sửa, luồng liên tục qua nhiều tài khoản đều do MSW xử lý ở /__mock/api. Request lọt khỏi worker nhận phản hồi từ Vite, không vào proxy BE. Phiên thật dùng /api. |

### Phần cần xác nhận trên dịch vụ thật

1. **8.09** · Tài khoản Manager theo tài liệu dev nhận 401. Cần một phiên Manager hợp lệ để xác nhận trên BE đang chạy. Vẫn giữ phương án A khi chưa có API theo lượt. Trong phiên mô phỏng, Dashboard chỉ gọi danh sách văn bản đến NEW của phòng, Documents chỉ gọi danh sách Incoming. Hai URL inbox không gọi danh sách văn bản.
2. **8.15 và 8.16** · Khi Admin thu hồi, dịch vụ đang chạy trả 403 và chỉ chấp nhận Manager của phòng ban hành. [WorkflowService.revoke](../../../../document-service/src/main/java/com/example/documentservice/service/WorkflowService.java) trong checkout cho phép cả Admin. Cần kiểm tra lại khi dịch vụ chạy đúng phiên bản hoặc có phiên Manager hợp lệ. Sau khi thu hồi thành công mới kiểm tra trình lại và cấp số mới trên BE.
3. **Quyền xem lịch sử** · Sau khi Admin từ chối, GET `/documents/1/history` trả 404 hai lần cho Admin. Employee là chủ bản thảo nhận 200 và đọc được lý do. Cần đối chiếu quyền đọc Draft của người khác nếu Admin được yêu cầu xem lịch sử sau khi từ chối.
4. **Giới hạn phiên Mock** · Trước khi tách đường dẫn, có request refresh và login Mock trả 403 ngoài MSW. Sau sửa, khi worker bỏ sót một GET, Vite trả HTML và FE báo lỗi tải danh sách. Đã chạy lại toàn bộ luồng liên tục, xác nhận các response của Mock đến từ service worker. Nếu tải lại trang Mock, phải tạo lại dữ liệu.

### Dữ liệu QA còn lại trên BE local

- Nhãn `QA78-151226-GH`. Mẫu #1 Notice v2 và #2 Letter đều đã ngưng dùng. Xác nhận lại bằng GET với Admin và danh sách rỗng với Employee.
- Chỉ cấu hình loại #3 được thay đổi. Đã xóa cấu hình thử bằng DELETE 204 và đọc lại GET 200 cho cả ba loại. Cả ba đều có 0 cấp, khớp trạng thái ban đầu.
- [Văn bản #1](http://localhost:5173/documents/1) còn Published với số `1/2026/TB` cùng lịch sử. [Bản #2](http://localhost:5173/documents/2) và [bản #3](http://localhost:5173/documents/3) là Draft của employee1. Các tệp đính kèm vẫn còn. Không dùng dữ liệu QA để kết luận tài khoản khác được quyền mở hai bản nháp này.
- SHA-256 của PDF gốc là `28EE6505A7FF89E61E38AC74A44BF11BC23C174F25EF07C9D50975D8ACF3AA58`. Bản #1 và #2 khớp trước và sau khi thay tệp. Bản #3 khớp PDF thay thế `3FC0B4AB97C9CA73B670517763572C23746C674BA74658FDFBEEB75A4DC1D942`.

### Bằng chứng và phạm vi ảnh hưởng

- `npm run check` đạt lint, Prettier, 327/327 test ở 55 tệp và build. Vite cảnh báo gói JS chính 561,14 kB sau khi thu nhỏ. Nhóm kiểm thử liên quan đạt 132/132.
- GitNexus CLI và MCP ở phạm vi all cùng báo HIGH cho toàn bộ nhánh đang làm, gồm 49 tệp đã theo dõi, 116 symbol và 13 luồng. Có cả thay đổi từ trước đợt QA. Đã kiểm tra riêng 24 tệp nguồn chưa được Git theo dõi và chạy `git diff --check -- front-end`.
- Đã đóng ba phiên Chrome thử nghiệm và dừng Vite riêng trên cổng 5199. FE 5173, gateway 9090 và document-service 8085 vẫn lắng nghe sau kiểm thử.

[Thư mục QA local](../../../output/playwright/fe07-fe08-20261215/) chứa ảnh và các PDF thử, được gitignore. Tiền tố `real-` là phiên dịch vụ thật, `mock-` là MSW, `sim-` là phản hồi mô phỏng.

- [Tạo từ mẫu](../../../output/playwright/fe07-fe08-20261215/real-06-edit.png) · [Bản dùng tệp thay thế](../../../output/playwright/fe07-fe08-20261215/real-11-replaced.png) · [Mẫu đã ngưng](../../../output/playwright/fe07-fe08-20261215/real-23-final.png)
- [Công bố thật](../../../output/playwright/fe07-fe08-20261215/real-16-issue.png) · [Phản hồi thu hồi](../../../output/playwright/fe07-fe08-20261215/real-17-recall-response.png) · [Lịch sử Mock](../../../output/playwright/fe07-fe08-20261215/mock-11-history.png)
- [Trước khi sửa phân trang](../../../output/playwright/fe07-fe08-20261215/mock-13-before.png) · [Sau khi sửa](../../../output/playwright/fe07-fe08-20261215/mock-13-fixed.png) · [Cấu hình trên điện thoại](../../../output/playwright/fe07-fe08-20261215/real-phone-fixed.png) · [Inbox mô phỏng](../../../output/playwright/fe07-fe08-20261215/sim-05-inbox.png)
- GitNexus upstream xếp LOW cho `FlowEditor` do `ApprovalFlowsPage` gọi, `PendingApprovalsList` do `PendingApprovalsPage` gọi và `DocumentDetailView` do `DocumentDetailPage` gọi. Các luồng tương ứng là sửa cấu hình, lọc và phân trang inbox, mở và sửa bản thảo. Với UNKNOWN, đã đối chiếu JSX ở AppRouter, DocumentsPage, DocumentDetailPage và nơi dùng `env.apiBaseUrl` trong Axios, chat và MSW.
