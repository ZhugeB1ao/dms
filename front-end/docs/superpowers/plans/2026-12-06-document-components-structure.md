# Kế hoạch sắp xếp component công văn

**Goal.** Giúp tìm component theo công việc đang sửa và bảo toàn mọi đường dẫn module mà ứng dụng, bộ test và lệnh build cần dùng.

**Architecture.** Trong `front-end/src/features/documents/components/`, tạo ba thư mục cùng cấp `drafts/`, `attachments/` và `workflow/`. Bảng và badge dùng chung nằm ở gốc. Các màn hình tiếp tục điều phối component qua alias `@/features/documents/components/`.

**Tech Stack.** React, TypeScript, Vite, Vitest, React Testing Library, MSW và GitNexus.

**Spec.** Cấu trúc đã chốt với người dùng ngày 06/12/2026, thể hiện đầy đủ trong bảng bên dưới. Phạm vi là refactor đường dẫn. Phần triển khai FE-05 và thư mục `incoming/` thuộc công việc tiếp theo. Khi thực thi có thể dùng skill `executing-plans` theo từng nhóm.

## Global Constraints

- Giữ tên file, tên export, props, logic nghiệp vụ, phân quyền và nội dung các test. Không thêm barrel `index.ts`, module chuyển tiếp hoặc dependency.
- Giữ nguyên vị trí `api/`, `pages/`, `permissions.ts`, `types.ts` và các bộ test cấp trang. Hai file trong `pages/` cần cập nhật import.
- Dùng quy ước import hiện có, gồm alias `@/`, đúng chữ hoa/thường và đuôi `.tsx`. Không thay hàng loạt mọi chuỗi `documents/components/` vì các import dùng chung vẫn hợp lệ.
- Chạy các bước dưới đây lần lượt. Cả ba nhóm đều sửa `DocumentDetailPage.tsx`. Kiểm tra Git status trước khi bắt đầu và chỉ stage các file thuộc refactor.

## Bản đồ di chuyển

Mỗi tên trong bảng là một file hiện có tại gốc `components/`. Đường dẫn đích là thư mục ở cột trái cộng với đúng tên file.

| Đích trong `components/` | Component | Test đi cùng |
| --- | --- | --- |
| `drafts/` | `DocumentFormDialog.tsx`, `DeleteDraftDialog.tsx` | `DocumentFormDialog.test.tsx`, `DeleteDraftDialog.test.tsx`, `DocumentMutation.test.tsx` |
| `attachments/` | `DocumentAttachmentsTab.tsx`, `AttachmentPreviewDialog.tsx`, `AttachmentVersionsPanel.tsx` | `DocumentAttachmentsTab.test.tsx` |
| `workflow/` | `DocumentWorkflowActions.tsx`, `SubmitForApprovalDialog.tsx`, `WorkflowReasonDialog.tsx`, `DocumentHistoryTab.tsx` | Các ca kiểm thử luồng nằm tại `pages/DocumentWorkflow.test.tsx` |
| Giữ tại gốc | `DocumentsTable.tsx`, `DocumentStatusBadge.tsx` | `DocumentStatusBadge.test.tsx` |

## Import cần cập nhật

Kiểm kê tại commit `9106d71`. Có **13 file di chuyển** (9 component, 4 test) và **12 dòng import cần sửa trong 5 file**. Số dòng dưới đây tham chiếu bản trước refactor.

| File chứa import | Dòng | Chèn thư mục vào đường dẫn của module |
| --- | --- | --- |
| `pages/DocumentsPage.tsx` | 28–29 | `drafts/` cho `DocumentFormDialog`, `DeleteDraftDialog` |
| `pages/DocumentDetailPage.tsx` | 15–19 | `drafts/` cho hai dialog bản nháp, `workflow/` cho `DocumentHistoryTab` và `DocumentWorkflowActions`, `attachments/` cho `DocumentAttachmentsTab` |
| `components/DocumentAttachmentsTab.tsx` (sẽ di chuyển) | 21–22 | `attachments/` cho `AttachmentPreviewDialog`, `AttachmentVersionsPanel` |
| `components/DocumentAttachmentsTab.test.tsx` (sẽ di chuyển) | 10 | `attachments/` cho `DocumentAttachmentsTab` |
| `components/DocumentWorkflowActions.tsx` (sẽ di chuyển) | 13–14 | `workflow/` cho `SubmitForApprovalDialog`, `WorkflowReasonDialog` |

Ba test bản nháp đi qua helper dựng route `@/test/documentFeature.tsx`, nên chỉ đổi vị trí file. `features/dossiers/pages/DossierDetailPage.tsx` import badge tại gốc. Hai kế hoạch FE-03 và FE-04 trước đây có ghi đường dẫn cũ như dấu mốc triển khai, tách chúng khỏi phép quét import thực thi.

## Review Focus

1. Cả trang danh sách lẫn trang chi tiết đều mở form tạo/sửa/xóa bản nháp.
2. Test của tab tệp và hai component con đều phân giải được module sau khi di chuyển.
3. Từ hộp thư chờ duyệt, Manager vẫn mở được chi tiết, dùng dialog, xem lịch sử và quay lại danh sách đã lọc.
4. Cả ba tab công văn vẫn dùng bảng chung và trang hồ sơ vẫn hiển thị badge.
5. Vitest tìm đủ bốn file test tại vị trí mới. Import cũ, bản sao còn sót hoặc khác biệt chữ hoa/thường đều phải được phát hiện trước khi merge.

## Các bước triển khai

### 1. Ghi mốc so sánh và kiểm tra ảnh hưởng

Mốc đã đo tại `9106d71` trước khi di chuyển file: lint và format đạt, 190/191 test đạt. Test duy nhất lỗi là `src/shared/api/http.test.ts`, dòng 17, do test kỳ vọng runtime mock tắt trong khi `front-end/.env` đặt `VITE_ENABLE_MOCKS=true`. Lệnh build chạy riêng thành công. GitNexus `detect-changes --scope all` báo không có thay đổi source. Dùng mốc này để phân biệt lỗi môi trường đã có với lỗi phân giải import xuất hiện sau refactor.

- [ ] Tại gốc repo, chạy `git status --short --branch` và `git rev-parse --short HEAD`. Nếu HEAD đã đổi, cập nhật lại bảng importer từ mã nguồn trước khi di chuyển.
- [ ] Kiểm tra độ mới của index GitNexus. Nếu cũ, chạy `node .gitnexus/run.cjs analyze --index-only` tại gốc. Chạy `impact` upstream với `includeTests: true` cho từng tên trong 9 component sẽ di chuyển. Báo người dùng trước khi sửa nếu có HIGH hoặc CRITICAL.
- [ ] Tại thời điểm lập kế hoạch, cả 9 kết quả upstream đều là UNKNOWN, 0 caller và 0 process được đồ thị xác định, index chậm một commit. Các import đã được xác nhận trực tiếp trong source ở bảng trên. Khi thực thi, đối chiếu cả mock, lazy import, import tương đối và script CI bằng tìm kiếm tên file trên repo. Đưa mọi importer mới vào đúng bước tương ứng.
- [ ] Từ `front-end/`, chạy `npm.cmd test -- src/features/documents` và `npm.cmd run check`. Ghi số file, số test, lỗi nếu có và cấu hình môi trường để so sánh cùng điều kiện sau refactor.

### 2. Di chuyển nhóm bản nháp

- [ ] Trong `components/`, tạo `drafts/` và dùng `git mv` cho đúng năm file trong dòng `drafts/` của bảng. Giữ tên `DocumentMutation.test.tsx`.
- [ ] Từ `front-end/`, chạy `npm.cmd test -- src/features/documents/components/drafts` trước khi sửa import. Kỳ vọng Vitest phát hiện đường dẫn cũ qua trang danh sách hoặc chi tiết. Dùng các test hiện có làm kiểm tra hồi quy.
- [ ] Thêm `drafts/` vào đúng bốn import ở `DocumentsPage.tsx` và `DocumentDetailPage.tsx`.
- [ ] Chạy `npm.cmd test -- src/features/documents/components/drafts src/features/documents/pages`. Xác nhận Vitest thu thập đủ ba file test bản nháp. Các ca tạo, sửa, xóa, xử lý 409 và hủy request khi rời trang đạt kết quả như mốc ban đầu.

### 3. Di chuyển nhóm tệp đính kèm

- [ ] Tạo `attachments/` và dùng `git mv` cho ba component cùng một file test ở bảng. Chạy `npm.cmd test -- src/features/documents/components/attachments` để thấy import cũ trỏ tới tab.
- [ ] Sửa bốn import ở ba nơi: trang chi tiết import tab, tab import hai component con, file test import tab. Ví dụ đường dẫn mới là `@/features/documents/components/attachments/DocumentAttachmentsTab.tsx`.
- [ ] Từ `front-end/`, chạy `npm.cmd test -- src/features/documents/components/attachments src/features/documents/pages/DocumentDetailPage.test.tsx`. Kiểm tra các ca xem trước PDF/ảnh, tải lên, thay phiên bản và quyền chỉ đọc.

### 4. Di chuyển nhóm workflow

- [ ] Tạo `workflow/` và dùng `git mv` cho đúng bốn component. Chạy `npm.cmd test -- src/features/documents/pages/DocumentWorkflow.test.tsx` để phát hiện đường dẫn cũ từ trang chi tiết.
- [ ] Sửa bốn import. Trong `DocumentDetailPage.tsx`, thêm `workflow/` cho actions và history. Trong `DocumentWorkflowActions.tsx`, thêm `workflow/` cho hai dialog. Giữ test xuyên trang tại `pages/`.
- [ ] Chạy `npm.cmd test -- src/features/documents/pages/DocumentWorkflow.test.tsx src/features/documents/pages/DocumentDetailPage.test.tsx`. Kiểm tra trình duyệt, từ chối có lý do, xử lý quyết định trên dữ liệu cũ và quay về inbox đúng bộ lọc.

### 5. Đối soát và nghiệm thu

- [ ] Từ gốc repo, chạy phép quét bên dưới. Kỳ vọng không có kết quả trong source và script đang dùng (exit code 1 của `rg` nghĩa là không khớp). Nếu có đường dẫn trong mock hoặc script chạy test, cập nhật theo bảng di chuyển.

```powershell
rg -n --hidden -g '!.git' -g '!.gitnexus' -g '!node_modules' -g '!dist' -g '!*.md' 'components[/\\](DocumentFormDialog|DeleteDraftDialog|DocumentMutation|DocumentAttachmentsTab|AttachmentPreviewDialog|AttachmentVersionsPanel|DocumentHistoryTab|DocumentWorkflowActions|SubmitForApprovalDialog|WorkflowReasonDialog)(\.test)?\b' .
```

- [ ] Đối chiếu `rg --files front-end/src/features/documents/components` với bảng. Phải có 5 file ở `drafts/`, 4 ở `attachments/`, 4 ở `workflow/`, 3 ở gốc. Kiểm tra tên đường dẫn Git ghi nhận đúng chữ hoa/thường.
- [ ] Từ `front-end/`, chạy lại `npm.cmd test -- src/features/documents` và so sánh số test với bước 1. Chạy `npm.cmd run check` để kiểm tra lint, format, toàn bộ test và build. Nếu chuỗi dừng ở một lỗi baseline, chạy riêng `npm.cmd run build` để vẫn xác nhận TypeScript và Vite phân giải hết module, rồi báo riêng kết quả từng lệnh.
- [ ] Kiểm tra nhanh qua UI: mở ba tab công văn, mở một bản nháp từ danh sách, xem tệp và lịch sử ở trang chi tiết, vào một công văn từ Pending approvals, mở hồ sơ có hiển thị badge. Dùng dữ liệu mock đang có cho các thao tác ghi.
- [ ] Từ gốc repo, xem cả diff đã stage và chưa stage qua `git diff HEAD --find-renames --stat` và `git diff HEAD --find-renames -- front-end/src`. Kết quả mong đợi là các lần di chuyển và 12 dòng import đã kiểm kê, hoặc số cập nhật nếu HEAD thay đổi. Giải thích mọi chênh lệch trước khi merge.
- [ ] Chạy `node .gitnexus/run.cjs detect-changes --scope all --repo docs` trước commit. Nếu trả về `partial: true` hoặc `truncated: true`, chạy lại với kết quả đầy đủ. Chỉ stage thay đổi thuộc phạm vi. Nếu cần commit, dùng `refactor(front-end): group document components by responsibility` theo quy ước repo.

**Khi một bước thất bại.** Dừng tại nhóm vừa di chuyển, tra module đầu tiên Vitest hoặc TypeScript báo thiếu trong bảng importer, sửa đúng đường dẫn và chạy lại cùng lệnh. Nếu cần hoàn tác trước commit, di chuyển ngược các file của riêng nhóm đó và phục hồi từng hunk import của nhóm trong hai trang. Cách này bảo toàn thay đổi của các nhóm trước và công việc song song của người khác.
