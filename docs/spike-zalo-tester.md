# Spike: Kiểm tra khả năng chạy Mini App ở chế độ Tester

**Mục tiêu:** Xác nhận có thể cho 20–30 người dùng Mini App qua bản Development/Testing (không phát hành, không cần xác thực doanh nghiệp).
**Thời gian dự kiến:** 30–60 phút
**Cần chuẩn bị:** Máy tính có Node.js (LTS) + VS Code, điện thoại cài Zalo, 2–3 đồng nghiệp sẵn sàng thử.

> Nguồn: tài liệu chính thức tại https://docs.zaloplatforms.com/docs/MA/intro/getting-started
> Những chỗ đánh dấu ⚠️ là **tài liệu không mô tả** — đây chính là thứ spike này cần trả lời.

---

## Bước 1 — Tạo Zalo App (~5 phút)

1. Vào https://developers.zalo.me, đăng nhập bằng tài khoản Zalo của bạn.
2. Tạo ứng dụng mới. Điền: Tên hiển thị, SĐT liên hệ, Email liên hệ, Danh mục, Mô tả.
3. Trong **Cài đặt** → chọn **Kích hoạt ứng dụng**.
4. Lưu lại **App ID** và **Khóa bí mật** (không chia sẻ khóa bí mật cho ai).

⚠️ Ghi lại: lúc tạo có hỏi "loại hình sở hữu" (cá nhân/doanh nghiệp) không? Có chặn tài khoản cá nhân không?

## Bước 2 — Tạo Mini App (~5 phút)

1. Vào https://mini.zalo.me/developers → góc phải chọn **Quản lý ứng dụng**.
2. Chọn Zalo App vừa tạo → **Tạo Mini App** → điền thông tin → **Tạo mới**.
3. Lưu lại **Mini App ID**.

> Lưu ý: Tên, mô tả, logo, danh mục, loại hình sở hữu **sau khi tạo muốn sửa phải mở ticket** — điền cẩn thận. Danh mục nên chọn nhóm "Tiện ích"/công cụ nội bộ, tránh F&B.

## Bước 3 — Dựng & deploy "Hello world" (~15 phút)

1. VS Code → Extensions → cài **Zalo Mini App Extension**.
2. Trong Extension → **Tạo Mới** → chọn template (gợi ý: template ZaUI có sẵn, TypeScript, Vite 5).
3. Bấm **Cấu hình** → nhập **Mini App ID** ở Bước 2.
4. Bấm **Đăng nhập** → quét QR bằng app Zalo trên điện thoại.
5. Mở hộp thoại **Deploy** → chọn loại **Development** → Deploy.
6. Nhận QR code + deep link → tự mở trên điện thoại để chắc chắn chạy được.

## Bước 4 — Kiểm tra quản lý thành viên ⭐ (quan trọng nhất)

Tìm trong console (mini.zalo.me/developers hoặc developers.zalo.me → ứng dụng của bạn) mục quản lý **thành viên / vai trò / phân quyền**.

⚠️ Ghi lại:
- Có những **vai trò** nào? (Admin / Developer / Tester / khác?)
- Vai trò thấp nhất có được **deploy** không? Có xem được **khóa bí mật** / sửa cài đặt không?
- Có hiển thị **giới hạn số thành viên** không?
- Thêm thành viên bằng gì? (SĐT, link mời, phải là bạn bè Zalo?) Người được mời có phải **chấp nhận** không?

## Bước 5 — Thử với người thật (~10 phút)

1. Thêm 2–3 đồng nghiệp với **vai trò thấp nhất** tìm được ở Bước 4.
2. Gửi deep link vào **một nhóm Zalo thử** (không phải nhóm chính).
3. Nhờ họ bấm link mở app.
4. Nhờ **một người chưa được thêm** bấm thử → kỳ vọng thấy lỗi *"Trang này không tìm thấy hoặc không hợp lệ"*.

⚠️ Ghi lại: người được thêm mở được không? Trên cả Android và iOS?

## Bước 6 — Độ ổn định của link

1. Sửa 1 dòng chữ trong app → deploy lại bản **Development**.
2. Bấm lại **link cũ** trong nhóm → có ra bản mới không?
3. Thử thêm: deploy 2 lần bản **Testing** → so sánh link của 2 phiên bản có giống nhau không.

⚠️ Ghi lại: link nào cố định để ghim vào nhóm?

## Bước 7 (tùy chọn) — Thử API cần cho bài toán

Trên tài khoản tester (không phải tài khoản của bạn):
- Lấy thông tin người dùng (tên, avatar, user ID) — user ID có giữ nguyên giữa các lần mở không?
- Chọn ảnh từ thư viện / chụp ảnh (cho tính năng upload voucher).

---

## Project spike: `miniapp/`

Dựng từ template chính thức `Zalo-MiniApp/zmp-blank-templates` (React + TypeScript + ZaUI + Tailwind). Trang chủ có 2 nút test: **Lấy thông tin của tôi** (`getUserInfo`) và **Chọn ảnh** (`chooseImage`).

```bash
cd miniapp
npm install          # đã chạy sẵn
npx zmp-cli login    # nhập Mini App ID 3634493167333112453, quét QR bằng Zalo
npx zmp-cli deploy   # chọn Testing + mô tả phiên bản
```

## Bảng ghi kết quả

| # | Câu hỏi | Kết quả | Ghi chú |
|---|---|---|---|
| 1 | Tài khoản cá nhân tạo được Zalo App + Mini App? | ✅ Cả hai đều được (2026-12-03). Mini App ID `3634493167333112453`, trạng thái DEV | Loại hình sở hữu bắt buộc chọn "Doanh nghiệp/HKD" (không có "Cá nhân"); danh mục Khác/Khác. Chưa KYB → chỉ bị ẩn khỏi tìm kiếm. Lỗi -4000 khi tạo trên Firefox (reCAPTCHA bị chặn bởi chống fingerprinting) → dùng Chrome/Edge |
| 2 | Các vai trò hiện có | Zalo App: chỉ "Admins". **Mini App (Quản lý → Phân quyền thành viên): Admin, Developer + mục riêng "Người dùng thử nghiệm"** | Tester tách khỏi quản trị viên, chỉ "có quyền truy cập vào phiên bản thử nghiệm" |
| 3 | Vai trò thấp nhất có quyền deploy / xem secret? | ✅ Tester: không (theo mô tả trên console). Developer mới deploy được | Không cần thêm ai làm Admin Zalo App |
| 4 | Giới hạn số thành viên | Zalo App: **tối đa 30 quản trị viên** (tính cả chủ app) | |
| 5 | Cách thêm thành viên (SĐT / link / cần chấp nhận?) | ✅ "Tạo link mời thử nghiệm" → QR/deep link, **hiệu lực 30 phút**, người nhận bấm và xác nhận | ✅ **1 link dùng chung được cho nhiều người** (đã thử 2 người, 2026-12-03). Danh sách tester hiện tên + Id người dùng, có nút Xóa. Chưa biết giới hạn số tester |
| 6 | Tester mở được link từ nhóm Zalo (Android / iOS)? | ✅ Tester mở được bản Testing v1 trên Android (2026-12-03). ⏳ Chưa thử iOS | |
| 7 | Người ngoài bị chặn đúng như kỳ vọng? | | |
| 8 | Link Development giữ nguyên sau deploy? | | |
| 9 | Link Testing giữ nguyên giữa các phiên bản? | | |
| 10 | Lấy được user ID ổn định? Chọn/chụp ảnh được? | ✅ Trên tài khoản **owner** (2026-12-03, Testing v1): getUserInfo trả tên + avatar + ID; chooseImage chọn được ảnh. ✅ Trên tài khoản **tester** cũng chạy được cả 2 API, không cần xin quyền; mỗi người có ID riêng | Lỗi UI: tiêu đề bị đè lên thanh trạng thái → cần padding safe-area khi làm app thật |

## Kết luận spike (2026-12-03)

- Chỉ có vai trò **Quản trị viên**, tối đa **30 người** → mọi người dùng sẽ là admin toàn quyền của app. Không đạt tiêu chí.
- **Quyết định đề xuất:** chuyển sang **Web App** (mở link trong nhóm Zalo). Giữ danh tính Zalo bằng tính năng **"Đăng nhập bằng Zalo"** (OAuth) của Zalo App "Lunch Time Team" đã tạo — cần spike nhỏ để xác nhận người ngoài danh sách admin đăng nhập được.

### ✅ Quyết định của chủ dự án (2026-12-03)

**Vẫn làm Zalo Mini App**, chạy ở chế độ Development/Testing, người dùng được thêm làm Quản trị viên (≤ 30 người), chấp nhận rủi ro quyền admin.
Biện pháp giảm rủi ro: phân quyền nghiệp vụ nằm ở backend riêng (không dựa vào vai trò Zalo), source + deploy chỉ từ máy/CI của chủ dự án, backup dữ liệu, giữ khả năng build ra Web App nếu vượt 30 người hoặc Zalo đổi chính sách.

### 🔄 Cập nhật sau khi tạo Mini App (2026-12-03)

Mini App **có vai trò "Người dùng thử nghiệm" riêng** → rủi ro "ai cũng là admin" **không còn**. Chưa biết: giới hạn số tester, cách thêm (Id người dùng?), tester có phải chấp nhận lời mời không.

## Tiêu chí quyết định

- ✅ **Đi tiếp Mini App (chế độ tester)** nếu: #4 ≥ 30 người (hoặc không giới hạn), #6 OK, có một link cố định (#8 hoặc #9), và có vai trò **không** deploy được (#3) — hoặc bạn chấp nhận rủi ro đó.
- ❌ **Chuyển sang Web App** nếu: giới hạn < 30, hoặc mỗi lần cập nhật phải gửi link mới, hoặc mọi tester đều có quyền deploy và bạn không chấp nhận.
