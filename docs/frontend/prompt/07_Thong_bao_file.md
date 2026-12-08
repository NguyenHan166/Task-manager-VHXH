# Prompt 07 — Thông báo và file mock

Tiếp tục trên dự án hiện tại. Hoàn thiện các luồng thông tin liên quan đến task. Dùng các entity chuẩn trong `data-contract.ts`, đọc/ghi chung `MockDb`.

## Thông báo

- Chuông topbar hiển thị số chưa đọc thật từ `notifications` của tài khoản hiện tại; dropdown 5 mục gần nhất, trang đầy đủ có lọc “Tất cả/Chưa đọc”.
- Click thông báo đánh dấu đã đọc rồi mở đúng task. Riêng thông báo `TEAM_INVITED` mở **thẻ lời mời giới hạn thông tin** để chấp nhận/từ chối; chưa chấp nhận thì không mở toàn bộ chi tiết task. Nếu entity không còn quyền truy cập, hiển thị thông báo phù hợp.
- Giao việc, nộp duyệt, trả lại, duyệt, bình luận, đổi hạn/người và mời việc nhóm phải tạo notification đúng người. Không thông báo cho người không liên quan hoặc tạo trùng khi render lại.
- Màn demo nhắc hạn có thể có nút “Chạy nhắc hạn mẫu” trong phần cài đặt demo: tạo mốc 24 giờ/quá hạn theo `dueAt`, không gửi lặp cùng người + task + mốc. Chú thích đây là mô phỏng scheduler, không chạy cron thật trong trình duyệt.

## File (bản mô phỏng UI)

- Cho chọn file tại task/submission với giới hạn cấu hình mặc định 20 MB và loại PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, JPG/PNG. Sau chọn, lưu **metadata** vào `FileObject` và `FileLink`, `status: MOCK_LOCAL`, `objectKey: null`.
- Hiển thị tên, loại, dung lượng, người thêm, đối tượng liên kết; có hủy liên kết theo quyền. Sau reload, metadata còn nhưng không hứa có thể tải bytes thật. Nếu muốn xem thử trong phiên hiện tại, dùng Object URL tạm và ghi rõ chỉ hiệu lực trong phiên.
- Không đưa secret R2 vào frontend, không tạo URL upload/download giả. Trên giao diện có nhãn ngắn “Tệp mẫu; chức năng lưu tệp sẽ kết nối R2 ở backend”.

Kết thúc bằng mô tả cách kiểm tra `n01` của Manager, `n03` của Staff và file `f02`.
