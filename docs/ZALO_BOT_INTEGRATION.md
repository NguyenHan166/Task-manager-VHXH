# Thông báo cá nhân qua Zalo Bot

## Luồng hoạt động

Task Manager lưu thông báo nghiệp vụ như hiện tại. Khi outbox realtime của ứng dụng phát sự kiện, hệ thống đồng thời đưa tin đủ điều kiện vào hàng đợi Zalo riêng trong PostgreSQL. Hàng đợi được xử lý cùng nhịp publisher realtime, không cần cron gửi Zalo riêng. Khóa duy nhất theo sự kiện và người nhận ngăn gửi trùng. Trước mỗi lần gửi, worker kiểm tra lại liên kết, quyền xem, loại thông báo đã chọn và hạn mức. Lỗi Zalo được lưu riêng cho quản trị viên và không chặn giao việc, sửa việc hoặc phê duyệt.

Ứng dụng gửi tin qua [Zalo Bot Platform](https://docs.zaloplatforms.com/zalo-bot). Tin chỉ gửi qua cuộc trò chuyện riêng đã được xác minh lúc liên kết. Các thông báo tự động dùng mã công việc, mốc thời gian, số liệu tổng hợp và liên kết yêu cầu đăng nhập. Chỉ nhập thông tin được phép chia sẻ qua Zalo khi soạn tin thủ công.

## Tạo bot và cấu hình

1. Mở Zalo, tìm **Zalo Bot Manager**, rồi chọn **Tạo bot**. Lưu Bot Token phía backend. [Hướng dẫn tạo bot](https://docs.zaloplatforms.com/docs/BOT/create_bot)
2. Điền cấu hình bên dưới vào `Server/.env` khi chạy local. Trên hạ tầng đang dùng, đặt biến ở phần cấu hình của dịch vụ backend. Không thêm Token hoặc secret vào frontend, tài liệu hay Git.
3. Chạy `npm ci`, `npm run db:migrate` và `npm run db:generate` trong thư mục `Server`. Migration `20261207170000_zalo_notifications` bổ sung bảng Zalo và chỉ mục tìm sự kiện theo thời gian. Sao lưu trước khi áp dụng lên môi trường đang vận hành.
4. Chạy `npm run zalo:bot -- token` để kiểm tra Token với `getMe`.

| Biến | Giá trị và mục đích |
| --- | --- |
| `ZALO_BOT_ENABLED` | `false` theo mặc định. Đổi thành `true` để bắt đầu nhận và gửi sau khi cấu hình hoàn chỉnh. |
| `ZALO_BOT_POLLING` | `true` chỉ khi chạy local với bot dev chưa có webhook. |
| `ZALO_BOT_TOKEN` | Bí mật được cấp bởi Zalo Bot Manager. |
| `ZALO_BOT_NAME` | Tên bot để người dùng tìm đúng trong Zalo. |
| `ZALO_BOT_URL` | Liên kết mở chính bot do Zalo cung cấp, nếu có. Để trống khi chưa có liên kết riêng. |
| `ZALO_WEBHOOK_SECRET` | Khóa ngẫu nhiên riêng, từ 8 đến 256 ký tự. Có thể tạo bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. |
| `ZALO_WEBHOOK_PUBLIC_URL` | URL HTTPS của backend, kết thúc bằng `/api/notifications/zalo/webhook`. |
| `ZALO_MONTHLY_MESSAGE_LIMIT` | Trần nội bộ ban đầu. Cấu hình người quản trị lưu trong DB sẽ được ưu tiên. Đối chiếu với gói thực tế trong Bot Manager. |
| `APP_URL` | Địa chỉ frontend người nhận truy cập được. Production yêu cầu HTTPS. `localhost` chỉ hoạt động trên chính máy chạy frontend. |

### Chạy thử tại máy local

1. Dùng một bot dành cho môi trường dev. Chạy `npm run zalo:bot -- webhook-info` để xác nhận không có webhook.
2. Bật `ZALO_BOT_ENABLED=true` và `ZALO_BOT_POLLING=true`, sau đó khởi động lại backend.
3. Mở **Hồ sơ cá nhân → Thông báo Zalo**. Chọn **Liên kết Zalo**, mở cuộc trò chuyện riêng với bot và gửi lệnh `/link` cùng mã hiển thị. Mã hết hạn sau 5 phút, chỉ dùng một lần. Giao diện tự cập nhật sau khi xử lý.
4. Nhấn **Gửi thông báo thử**. Tin vào hàng đợi trước, sau đó kiểm tra **Nhật ký gửi** và xác nhận tin đến trong Zalo. Có thể dùng `npm run zalo:bot -- send-test USER_UUID --confirm` cho tài khoản đã liên kết.

### Webhook trên hạ tầng hiện tại hoặc Railway

1. Cấu hình hostname HTTPS công khai của backend và frontend. Chạy migration trong bước triển khai của backend rồi chạy ứng dụng như hiện tại. Kiểm tra endpoint health hiện có.
2. Bật Zalo, tắt polling và đặt webhook URL và secret. Chạy `npm run zalo:bot -- webhook-set --confirm` từ môi trường có đúng biến. Lệnh sẽ thay đổi cấu hình bên phía Zalo, nên dùng đúng bot.
3. Dùng `npm run zalo:bot -- webhook-info` và `npm run zalo:bot -- webhook-test` hoặc **Kiểm tra kết nối** trong trang quản trị. Xác nhận bằng một liên kết thật từ tài khoản thử. Zalo có thể lưu URL dù bước kiểm tra webhook thất bại.
4. Nếu có nhiều bản sao backend, giữ cùng database và cùng cấu hình Zalo. Hàng đợi sử dụng khóa transaction PostgreSQL. Chạy polling chỉ ở một tiến trình local.

Webhook phải truy cập được qua Internet. Zalo gửi secret trong header `X-Bot-Api-Secret-Token`. Chế độ webhook và polling loại trừ nhau. [Đăng ký webhook](https://docs.zaloplatforms.com/docs/BOT/apis/setWebhook) · [Kiểm tra webhook](https://docs.zaloplatforms.com/docs/BOT/apis/testWebhook) · [Polling](https://docs.zaloplatforms.com/docs/BOT/apis/getUpdates)

## Cài đặt và vận hành

- Người dùng vào **Hồ sơ cá nhân → Thông báo Zalo** để liên kết, xem trạng thái, gửi thử hoặc hủy liên kết. Liên kết mới tự bật thông báo. Tài khoản đã tắt thông báo trước đây có thể bật lại tại đây.
- Trưởng phòng vào **Cài đặt → Tích hợp Zalo** để xem kết nối, hạn mức, người dùng, trạng thái giao nhận và nhật ký. Có bộ lọc, CSV trang hiện tại, hủy tin chờ và gửi lại các lỗi đủ điều kiện.
- Trong **Gửi thông báo**, chọn người qua bảng Người dùng hoặc chọn theo vai trò/tất cả tài khoản đủ điều kiện. Xem trước và xác nhận. Có thể đặt giờ theo giờ Việt Nam hoặc để trống để xếp hàng gửi ngay.
- Trong **Thiết lập và mẫu tin**, có thể đặt giới hạn hằng ngày/tháng và mẫu tin. Đánh dấu khẩn khi gửi thông báo chung vẫn được dùng để ưu tiên trong hàng đợi.
- Các loại tin công việc đang dùng gồm được giao nhiệm vụ, cập nhật nhiệm vụ, nộp kết quả, kết quả bị trả lại, được giao nhiệm vụ phối hợp, được bổ sung vào nhiệm vụ đang thực hiện, thay đổi người thực hiện, nhắc hạn trước 1 ngày, đến hạn hôm nay và quá hạn. Các lựa chọn loại tin đã lưu từ trước vẫn được áp dụng.
- Bot gửi thông báo tự động cả ngoài giờ và cuối tuần. Nhắc hạn trước 1 ngày, đến hạn hôm nay và quá hạn được rà mỗi 30 phút, gộp theo loại tin và mỗi người nhận tối đa một bản nhắc mỗi loại mỗi ngày. Sự kiện công việc được đưa vào hàng đợi theo outbox thông báo app và xử lý theo nhịp publisher realtime 5 giây. Local nhận lệnh bot bằng long polling. Môi trường có HTTPS công khai nên dùng webhook để bỏ polling.
- Các lệnh Zalo `/help`, `/link`, `/congviec`, `/homnay`, `/deadline`, `/quahan`, `/lichhop`, `/pheduyet`, `/thongbao`, `/test`, `/unlink` chỉ tra cứu hoặc hướng dẫn. Trang lịch hiện tổng hợp hạn nhiệm vụ, nên không phát sự kiện tạo, sửa, hủy hoặc nhắc họp độc lập.
- Lệnh tra cứu như `/deadline` hoặc `/quahan` vẫn trả kết quả khi người dùng chủ động gọi bot. Bình luận và đính kèm tệp không nằm trong danh sách thông báo tự động hiện tại.

## Hạn mức và xử lý lỗi

- Zalo giới hạn nội dung văn bản từ 1 tới 2.000 ký tự và tính mỗi lần gọi `sendMessage` vào hạn mức tin nhắn tháng. Bảng quản trị tính số lượt thử mà ứng dụng đã dự trù, kể cả lần lỗi hoặc lệnh bot. Đối chiếu mức chính thức trên Bot Manager. [Tài liệu sendMessage](https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage)
- **API đã nhận** nghĩa là Zalo chấp nhận yêu cầu gửi. Ứng dụng không có xác nhận đã đọc.
- Sai Token hoặc Token bị thu hồi: kiểm tra bằng lệnh `token`. Thay Token trong cấu hình phía backend rồi khởi động lại. Nếu thay sang bot có ID khác, người dùng cần liên kết lại.
- Tin đã quá hạn, tài khoản bị khóa, liên kết đã đổi hoặc người nhận tắt loại tin sẽ được bỏ qua. Hạn mức, mã lỗi và lần gửi gần nhất hiện ở quản trị.
- HTTP 429 được hoãn theo `Retry-After` khi có. Lỗi tạm thời được thử lại tối đa năm lần. Nếu mạng đứt sau khi gửi yêu cầu, hoặc tiến trình dừng lúc đang gửi, trạng thái `SEND_UNCONFIRMED` yêu cầu kiểm tra Zalo trước khi tạo một tin mới. API không công bố khóa idempotency cho `sendMessage`, nên hệ thống không tự gửi lại trong trường hợp chưa rõ Zalo đã nhận hay chưa.
- Tạm dừng bằng `ZALO_BOT_ENABLED=false` rồi khởi động lại. Nếu cần hủy webhook, dùng `npm run zalo:bot -- webhook-delete --confirm` sau khi kiểm tra đúng bot.
- Khi rollback mã ứng dụng, tắt Zalo và quay về phiên bản backend/frontend trước đó. Giữ các bảng Zalo để bảo toàn lịch sử và tùy chọn. Việc xóa các bảng là bước bảo trì DB riêng, chỉ thực hiện sau sao lưu và xác nhận.

## Tham chiếu kỹ thuật

| Quyền | API mới |
| --- | --- |
| Tài khoản đã đăng nhập | `GET /api/notifications/zalo/me`, `POST /api/notifications/zalo/link-code`, `DELETE /api/notifications/zalo/link`, `PATCH /api/notifications/zalo/preferences` (bật lại bằng `{ "enabled": true }`), `POST /api/notifications/zalo/test` |
| Zalo Bot Platform | `POST /api/notifications/zalo/webhook` với secret header |
| Trưởng phòng | `GET /api/admin/zalo`, `GET /api/admin/zalo/connection`, `GET /api/admin/zalo/users`, `DELETE /api/admin/zalo/users/:id/link`, `POST /api/admin/zalo/users/:id/test` |
| Trưởng phòng | `GET /api/admin/zalo/jobs`, `POST /api/admin/zalo/jobs/:id/retry`, `POST /api/admin/zalo/jobs/:id/cancel`, `PATCH /api/admin/zalo/config`, `POST /api/admin/zalo/announcements` |

Kiểm thử nhanh với `npm run zalo:check`. Thêm `-- --db` để chạy trên schema tạm trong PostgreSQL local với phản hồi API Zalo giả lập. Kiểm thử gửi thật cần một tài khoản Zalo chủ động gửi mã cho bot và kiểm tra tin trong cuộc trò chuyện.

### Mã nguồn và cấu hình

- Backend mới trong `Server/src/modules/notifications/zalo/`: `zalo-api.ts`, `zalo-domain.ts`, `zalo.controller.ts`, `zalo-account.service.ts`, `zalo-bot.service.ts`, `zalo-delivery.service.ts`, `zalo-schedule.service.ts`, `zalo-task-summaries.ts` và `zalo-admin.service.ts`.
- Frontend mới trong `Frontend/src/features/notifications/`: `ZaloPreferences.tsx` và `ZaloAdminPage.tsx`. Các điểm tích hợp là `ProfilePage.tsx`, `SettingsPage.tsx`, `main.tsx` và `LoginPage.tsx`.
- Backend hiện có được mở rộng trong `notifications.module.ts`, `schema.prisma`, `.env.example` và `package.json`. Migration nằm ở `Server/prisma/migrations/20261207170000_zalo_notifications/migration.sql`.
- Lệnh quản trị và bộ kiểm thử nằm ở `Server/scripts/zalo-bot.ts` và `Server/scripts/check-zalo.ts`.
