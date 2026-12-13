# Lunch Time Team

Zalo Mini App đặt cơm trưa và quản lý voucher nội bộ. Tài liệu: [docs/PRD.md](docs/PRD.md), [docs/tech-design.md](docs/tech-design.md).

```
miniapp/   Zalo Mini App (React + ZaUI)       – Mini App ID 3634493167333112453
server/    Backend API (Hono + SQLite)
docs/      PRD, nghiệp vụ, thiết kế
```

**Trạng thái:**
- **1a:** vào app bằng Zalo, quán & thực đơn, đợt theo ngày, đặt/sửa/huỷ đơn (không giới hạn số quán, ai cũng thấy ai đã đặt quán nào), tổng hợp và copy text gửi quán, admin sửa hoặc đặt hộ, quản lý thành viên.
- **1b:** gửi ảnh voucher hoặc chuyển khoản, app tự đọc ảnh (QR + chữ, chạy trên điện thoại), voucher gom theo quán (người thừa bù người thiếu, ai cũng nộp hộ được), gửi nhiều ảnh một lần, trạng thái Thiếu/Đủ/Thừa theo quán, nhắc 14:00, hạn 18:30, admin theo dõi/duyệt/sửa, copy danh sách nhắc, chốt ngày, ZIP ảnh theo quán, ảnh tự xoá sau 3 ngày.

## 🚀 Deploy (Cloudflare, miễn phí, chạy 24/7)

👉 Làm theo **[docs/deploy-cloudflare.md](docs/deploy-cloudflare.md)**. Các mục 1–2 bên dưới chỉ dùng để chạy thử trên máy.

---

## 1. Chạy thử trên máy (trình duyệt, tài khoản giả lập)

```bash
cd server && npm install && npm test
```
```bash
cd miniapp && npm install
```

Chạy server ở chế độ dev (chấp nhận header `X-Dev-User` thay cho token Zalo):
```bash
cd server && AUTH_DEV=1 DB_PATH=./data/dev.db npx tsx watch src/index.ts
```
Chạy app (đọc `miniapp/.env.development`: `VITE_API_URL=http://localhost:8787`, `VITE_DEV_USER=admin`):
```bash
cd miniapp && npx vite . --port 3000
```
Mở http://localhost:3000. Ở tab **Tôi** có nút đổi người dùng giả lập (admin / nam / lan / huy).

> ⚠️ Không bao giờ bật `AUTH_DEV=1` trên server mà người khác truy cập được.

---

## 2. Chạy thử trên Zalo thật (server trên máy + đường hầm HTTPS tạm thời)

Mini App chạy trong Zalo nên cần backend có **HTTPS công khai**. Để thử nhanh mà chưa thuê hosting, dùng `cloudflared` quick tunnel.

**B1. Khai báo khoá bí mật** (chỉ làm một lần). Tạo file `server/.env`:
```
ZALO_APP_SECRET=<Khóa bí mật của Zalo App "Lunch Time Team" trên developers.zalo.me>
DB_PATH=./data/lunch.db
```
File này nằm trong `.gitignore`, **không gửi cho ai**.

**B2. Chạy server thật** (terminal 1):
```bash
cd server && npm run build && npm start
```

**B3. Mở đường hầm** (terminal 2, giữ chạy):
```bash
scripts/tunnel.sh
```
Script này bỏ qua `~/.cloudflared/config.yml` (cấu hình của dự án khác trên máy khiến mọi request bị 404).

**B4. Build và deploy Mini App** (terminal 3). Script tự lấy địa chỉ đường hầm, kiểm tra API có trả lời rồi mới deploy:
```bash
scripts/deploy-miniapp.sh
```
Chọn **Testing**, ghi mô tả phiên bản rồi mở QR hoặc link trên Zalo.

**Người mở app đầu tiên sẽ tự thành admin**, nên **bạn mở trước** rồi mới gửi link cho người khác.

> Mỗi lần chạy lại `cloudflared`, địa chỉ sẽ đổi và phải deploy lại (mất 1 lượt trong quota 60 lượt Testing mỗi tháng). Khi dùng thật cần chuyển sang hosting cố định.

---

## 3. Sao lưu / nạp lại thực đơn

Thực đơn hiện tại (3 quán, 40 món) đã lưu ở [server/seed/restaurants.json](server/seed/restaurants.json).

```bash
cd server && npm run menu:export
```
Xuất quán và thực đơn từ CSDL ra `seed/restaurants.json`. Nên chạy lại mỗi khi sửa thực đơn trên app.

```bash
cd server && npm run menu:import
```
Nạp file vào CSDL (ví dụ khi chuyển sang hosting mới hoặc lỡ xoá DB). Lệnh này an toàn khi chạy nhiều lần: quán khớp theo tên, món khớp theo **tên + giá**, chỉ thêm hoặc cập nhật, **không xoá** gì.

## 4. Kiểm thử
- `cd server && npm test`: 76 test (giờ mở/khoá, không giới hạn số quán, ai đã đặt, gom voucher theo quán, giá, tổng hợp, voucher, gửi hộ, chuyển khoản, chốt ngày, link ký, ZIP, xoá ảnh, xác minh token Zalo).
- `cd server && npm run typecheck`: kiểm tra kiểu cho cả bản Node và bản Worker.
- `cd miniapp && npx -p typescript@5.6.3 tsc --noEmit -p . && npm run build`
