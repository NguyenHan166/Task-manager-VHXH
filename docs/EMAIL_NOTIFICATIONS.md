# Thông báo công việc qua email

Backend gửi email bằng Gmail API và OAuth refresh token. Khi triển khai tính năng, mọi tài khoản đều tắt nhận email mặc định. Mỗi người có một công tắc bật/tắt ở **Hồ sơ cá nhân → Thông báo qua email**. Danh sách sự kiện và nhắc hạn được cố định theo luồng tự động của Zalo; người dùng không chọn từng loại.

## Biến môi trường

Sao chép các tên khóa từ `Server/.env.example` vào `.env` cục bộ. Không commit `.env` hoặc đưa khóa OAuth vào log.

```dotenv
EMAIL_ENABLED=true
EMAIL_PROVIDER=gmail_api
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
GMAIL_REFRESH_TOKEN=
GMAIL_REDIRECT_URI=https://developers.google.com/oauthplayground
EMAIL_FROM=
EMAIL_FROM_NAME="Hệ thống quản lý công việc"
APP_URL=http://localhost:5173
```

Gmail API phải được bật cho dự án Google Cloud; OAuth refresh token cần quyền gửi thư (`gmail.send`). `EMAIL_FROM` cần là tài khoản OAuth hoặc địa chỉ gửi thay thế đã được cấu hình trong Gmail. `APP_URL` được dùng để tạo đường dẫn mở nhiệm vụ trong ứng dụng.

## Luồng gửi

- Mọi tài khoản hiện có được tắt nhận email khi áp dụng migration opt-in; tài khoản mới cũng mặc định tắt. Khi người dùng tắt email, email đang chờ sẽ bị hủy.
- Hệ thống gửi cố định các sự kiện Zalo tự động hỗ trợ: giao/cập nhật nhiệm vụ, mời phối hợp, nộp/trả kết quả, thay đổi người thực hiện và nhắc trước một ngày, đến hạn hôm nay, quá hạn. Thông báo khẩn gửi thủ công trên Zalo không tự động chuyển thành email.
- Email lấy sự kiện từ outbox và nhắc hạn dùng cùng bộ lọc, nội dung tổng hợp với Zalo. Không quét lại toàn bộ nhiệm vụ cho mỗi lần cập nhật.
- Hàng đợi PostgreSQL dùng khóa duy nhất, `FOR UPDATE SKIP LOCKED`, thử lại tối đa 5 lần và hết hạn sau 72 giờ. Email thử chỉ gửi khi người dùng đã bật email và chủ động bấm nút.
- Trước khi gửi, backend kiểm tra lại trạng thái tài khoản, tùy chọn email và quyền đọc nhiệm vụ hiện tại. Nội dung email không đính kèm tệp.
- API quản trị: `GET /api/admin/email/jobs`, `POST /api/admin/email/jobs/:id/retry`, `POST /api/admin/email/jobs/:id/cancel`.
- `EMAIL_ENABLED` bật/tắt tích hợp toàn hệ thống; tùy chọn tài khoản chỉ có tác dụng khi tích hợp được bật.

Sau khi cập nhật schema, áp dụng migration bằng `npm run db:migrate` trong `Server`. Thư thử được gửi thật chỉ khi người dùng đã bật nhận email và bấm **Gửi email thử** trong hồ sơ.
