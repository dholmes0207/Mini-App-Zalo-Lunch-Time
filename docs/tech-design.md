# Thiết kế kỹ thuật (giai đoạn 1a + 1b)

## Cấu trúc repo
```
miniapp/   Zalo Mini App – React + TypeScript + ZaUI + Tailwind
server/    Backend – Node 22 + TypeScript + Hono + SQLite (better-sqlite3) + zod
docs/      PRD, quyết định nghiệp vụ, spike
assets/    icon, banner
```

## Quyết định
| Chủ đề | Quyết định | Lý do |
|---|---|---|
| Backend | Hono trên Node | Nhẹ, dễ test bằng `app.request()` |
| CSDL | **SQLite** (1 file) | 30 người dùng; deploy đơn giản (1 VPS/1 volume), backup = copy file |
| Ảnh (1b) | Lưu đĩa cạnh DB, cron xoá sau 3 ngày | Không cần dịch vụ ngoài |
| Đăng nhập | Mini App gửi **Zalo access token** (`getAccessToken`) → server gọi `graph.zalo.me/v2.0/me` lấy ID | Không tin ID do client gửi |
| Tên/ảnh đại diện | Client lấy bằng `getUserInfo` rồi gửi lên `PUT /me/profile` | Access token mặc định chỉ có ID |
| Admin đầu tiên | Người dùng đầu tiên đăng ký tự thành admin (hoặc `ADMIN_ZALO_IDS`) | Owner mở app trước |
| Trạng thái đợt | **Tính theo giờ server** mỗi lần đọc (scheduled → open → late → locked → finalized) | Không cần cron để khoá đơn |
| Giờ | Mốc giờ lưu dạng ISO UTC, nhập/hiển thị theo Asia/Ho_Chi_Minh | Tránh lệch đồng hồ điện thoại |
| Test thiết bị thật | `cloudflared` quick tunnel → HTTPS công khai tạm thời | Chưa cần thuê hosting để thử |
| Dev trên trình duyệt | `AUTH_DEV=1` + header `X-Dev-User` | `zmp start` không có token Zalo thật |

## Cập nhật giai đoạn 1b (04/12/2026)
| Chủ đề | Quyết định | Lý do |
|---|---|---|
| Hosting | **Cloudflare Workers + 1 Durable Object (SQLite)** – `server/src/worker.ts`, `wrangler.toml` | Miễn phí, luôn bật, không cần thẻ, không cần bật máy |
| Lớp DB | Interface đồng bộ `db-types.ts`; Node dùng better-sqlite3 (`db.ts`), Worker dùng `ctx.storage.sql` (`do-db.ts`) | Cùng một code nghiệp vụ, test bằng Node |
| Ảnh voucher | BLOB trong bảng `payment_images` của DO, nén JPEG ≤1600px ở client, xoá sau 3 ngày (dọn dẹp mỗi giờ khi có request) | Không cần R2 (R2 đòi thẻ) |
| Xem ảnh / ZIP | Link ký HMAC có hạn 2 giờ: `/files/payments/:id`, `/files/zip/:round/:restaurant` | `<img>` và trình duyệt ngoài không gửi được header Authorization |
| OCR | **Chạy trên điện thoại**: jsQR (mã) + tesseract.js tiếng Việt (chữ, tải lười ~5MB từ CDN), đọc lại dải ảnh dưới dòng "giá trị hóa đơn" để lấy số lượt | Worker gói miễn phí giới hạn CPU, không chạy OCR được |
| Kiểm tra voucher | Server: mã trùng → chặn; tên quán khớp quán khác → chặn; không khớp quán nào / sai ngày → gắn cờ cho admin duyệt | Đọc nhầm không chặn người dùng oan |
| OCR bằng AI (tuỳ chọn) | `POST /api/ocr` → OpenAI Responses API (JSON schema strict), key là secret `OPENAI_API_KEY`; giới hạn lượt/người/ngày + cả nhóm/ngày; chỉ admin + thành viên được cấp (bảng `ai_ocr_access`), người khác 403; lỗi → client tự dùng tesseract | Nhanh hơn, không tải 5MB, đọc tốt ô "số lượt" và ảnh chuyển khoản; key không lộ ra app |
| Chốt voucher từng quán | Bảng `round_restaurant_closures`; quán đã chốt chặn gửi/xoá ảnh, bỏ khỏi danh sách nhắc | Gửi quán sớm, không chờ hạn 18:30 |
| QR quán & ảnh món | Bảng `restaurant_images` (voucher_qr / pay_qr) và `menu_item_images`, BLOB trong SQLite, không tự xoá. Link ký HMAC theo phiên bản ảnh (`?v=updated_at&sig=`) nên cache được lâu | Quét QR áp voucher / chuyển khoản từ xa; chọn món có hình |
| Thực đơn từ ảnh (AI) | `POST /api/admin/menu-ocr` → OpenAI trả món, giá, khung ảnh (phần nghìn); admin duyệt rồi `POST …/menu-from-photo` (khớp theo tên, chỉ ẩn không xoá); ảnh món cắt trên điện thoại từ ảnh gốc | Không phải nhập tay menu |
| Mã nhóm (đăng nhập app nội bộ) | Người mới vào `pending_members`; mọi API trừ `/api/me`, `/api/me/profile`, `/api/join` trả 403 `not_member` cho tới khi nhập mã (`app_settings.join_code`, sai tối đa 10 lần/giờ) hoặc admin duyệt (`PATCH /api/admin/users/:id {approve:true}`) | Chính sách duyệt Zalo 6.4: app nội bộ phải có màn đăng nhập; chặn người lạ khi public |
| Chính sách & điều khoản | Trang trong app `/privacy`, `/terms`; tên đơn vị + liên hệ ở `miniapp/src/lib/legal.ts` | Chính sách duyệt Zalo 4.8 |
| Quyền tên/ảnh Zalo | Không hỏi khi mở app; chỉ đồng bộ ngầm nếu đã cho phép (`getSetting`), còn lại hỏi qua thẻ có giải thích + nút "Cho phép" | Chính sách duyệt Zalo 6.1/6.3 |
| Xác minh Zalo | `appsecret_proof` = HMAC-SHA256(token, app secret) bằng WebCrypto | Bắt buộc từ 01/01/2024; chạy được cả Node lẫn Workers |
