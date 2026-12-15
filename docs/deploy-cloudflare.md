# Hướng dẫn deploy lên Cloudflare (miễn phí, chạy 24/7, không cần bật máy)

> Thời gian: khoảng **15–20 phút**. Làm lần lượt từ trên xuống, mỗi bước có cách kiểm tra.
> Mọi lệnh chạy trong terminal, tại thư mục dự án `~/Workspace/personal/Mini-App-Zalo-Lunch-Time`.

## Tổng quan

```
Điện thoại (Zalo) ──► Mini App "Lunch Time Team" (bản Testing trên Zalo)
                          │  HTTPS
                          ▼
             Cloudflare Worker  https://lunch-time.<tên-bạn>.workers.dev
                          │
                          ▼
             Durable Object (SQLite): người dùng, quán, đơn, voucher + ảnh
```

- **Miễn phí**: gói Workers Free (100.000 request/ngày, đủ dùng cho 30 người).
  Dữ liệu nằm trong Durable Object SQLite, cũng thuộc gói miễn phí.
- **Không cần thẻ**, không cần bật máy tính.
- Ảnh voucher tự xoá sau 3 ngày. Thông tin chữ (mã, mệnh giá, quán) được giữ lại.
- Phần đọc ảnh voucher (OCR) chạy **ngay trên điện thoại**, server không phải xử lý.

## Cần chuẩn bị

| | Ghi chú |
|---|---|
| Tài khoản Cloudflare | Đã có. Đăng nhập được trên trình duyệt là đủ |
| **Khoá bí mật Zalo App** | developers.zalo.me → app **Lunch Time Team** → *Khóa bí mật của ứng dụng* (bấm 👁 rồi copy) |
| Node.js + npm | Đã có trên máy |
| Đăng nhập zmp-cli | Đã đăng nhập tối qua. Nếu hết hạn thì xem bước 6 |

---

## Bước 1. Cài thư viện (1 phút)

```bash
cd server && npm install
```
```bash
cd ../miniapp && npm install && cd ..
```

**Kiểm tra:** không có dòng `ERR!`.

## Bước 2. Đăng nhập Cloudflare cho wrangler (1 phút)

```bash
cd server && npx wrangler login
```

- Trình duyệt mở trang Cloudflare. Bấm **Allow** để cho wrangler quyền deploy.
- Quay lại terminal và đợi dòng `Successfully logged in`.

**Kiểm tra:**
```bash
npx wrangler whoami
```
Phải hiện email và Account ID của bạn.

> Nếu máy có nhiều tài khoản Cloudflare, wrangler sẽ hỏi chọn account. Chọn tài khoản bạn muốn dùng (ví dụ tài khoản đang giữ tên miền indevs.in).

## Bước 3. Deploy backend lần đầu (2 phút)

Vẫn đứng trong thư mục `server`:
```bash
npx wrangler deploy
```

Kết quả mong đợi (cuối output):
```
Deployed lunch-time triggers
  https://lunch-time.<tên-bạn>.workers.dev
```
👉 **Copy lại địa chỉ `https://lunch-time.….workers.dev` này.** Từ đây gọi nó là `API_URL`.

**Các lỗi có thể gặp:**
- **"You need to register a workers.dev subdomain"**: vào dash.cloudflare.com → **Workers & Pages** → chọn một subdomain (ví dụ `duyluu`) → rồi chạy lại `npx wrangler deploy`.
- **Lỗi về Durable Objects / "paid plan"**: kiểm tra `wrangler.toml` đang dùng `new_sqlite_classes` (đã cấu hình sẵn). Gói miễn phí chỉ hỗ trợ Durable Object loại SQLite. Nếu vẫn báo lỗi, chụp màn hình gửi lại.

## Bước 4. Đặt khoá bí mật Zalo (1 phút)

```bash
npx wrangler secret put ZALO_APP_SECRET
```
Wrangler hỏi `Enter a secret value:` → **dán Khoá bí mật Zalo App** → Enter.
(Khoá được lưu mã hoá trên Cloudflare, không nằm trong code. Không gửi khoá cho ai.)

**Kiểm tra:** mở trên trình duyệt hoặc chạy:
```bash
curl https://lunch-time.<tên-bạn>.workers.dev/api/health
```
Phải trả về `{"ok":true,"time":"…"}`.

Nếu thấy dòng "Server chưa có ZALO_APP_SECRET" thì quay lại làm Bước 4.

## Bước 5. Deploy Mini App trỏ tới backend mới (2 phút)

Về thư mục gốc dự án và chạy (thay đúng `API_URL` của bạn):
```bash
cd .. && scripts/deploy-miniapp.sh https://lunch-time.<tên-bạn>.workers.dev
```

Script làm 3 việc:
1. Gọi `API_URL/api/health`. **API không trả lời thì script dừng, không deploy.**
2. Ghi `VITE_API_URL` vào `miniapp/.env.production`.
3. Chạy `zmp-cli deploy`: chọn **Testing**, mô tả ví dụ `Phase 1b – Cloudflare`.

Cuối output sẽ có **QR** và `Version: N`.

### Link cố định và lối tắt (không phải gửi lại link sau mỗi lần deploy)

Link bản Testing luôn kèm số phiên bản (`zalo.me/s/<id>/?env=TESTING&version=N`). Vì vậy:

- Khi build, đặt `VITE_APP_VERSION` bằng **số phiên bản sắp tạo**: số lớn nhất trong Quản lý phiên bản + 1, ví dụ `VITE_APP_VERSION=26 npx zmp-cli deploy`.
- Mỗi lần mở app, bản đó báo số của mình lên máy chủ. Máy chủ giữ số lớn nhất.
- `https://lunch-time.<tên-bạn>.workers.dev/app` luôn chuyển tới bản mới nhất. Chỉ cần gửi link này một lần.
- Mở bản cũ (qua lối tắt cũ hoặc link cũ) thì app tự mở bản mới, hoặc hiện nút "Mở bản mới".
- Số bị sai thì chủ app sửa ở Quản lý → "Link mở app cố định".

## Bước 6. (Chỉ khi cần) Đăng nhập lại zmp-cli

Nếu bước 5 báo lỗi đăng nhập hoặc token:
```bash
cd miniapp && npx zmp-cli login
```
Nhập Mini App ID `3634493167333112453`, quét QR bằng Zalo, rồi làm lại bước 5.

## Bước 7. Mở app lần đầu: bạn phải là người đầu tiên (rất quan trọng)

Backend mới có **CSDL trống**, và **người đầu tiên mở app sẽ tự thành admin**.

1. **Bạn** mở Mini App trên Zalo (quét QR ở bước 5, hoặc vào console → Danh sách phiên bản).
2. Tab **Tôi** phải hiện chữ **Admin**.
3. Vào **Quản lý → Quán & thực đơn → "Nạp thực đơn đã lưu"**. App nạp 3 quán, 40 món đã nhập tối qua.
4. **Quản lý → Tạo đợt hôm nay** → tick các quán → **Tạo đợt**. Giờ mặc định: 09:45 / 10:30 / 10:40 / nhắc 14:00 / hạn 18:30.

> Dữ liệu đơn hàng thử tối qua nằm trong CSDL trên máy, **không** chuyển sang Cloudflare. Chỉ thực đơn được nạp lại.

## Bước 8. Mời mọi người

1. Console Zalo Mini App → **Quản lý → Phân quyền thành viên → Người dùng thử nghiệm → Thêm người dùng mới → Tạo link mời thử nghiệm**.
2. Dán link vào nhóm Zalo. **Link chỉ có hiệu lực 30 phút**, nhắc mọi người bấm ngay.
3. Người đã là tester từ trước **không cần mời lại**.
4. Gửi QR hoặc link của **bản Testing mới nhất** vào nhóm.

## Bước 9. Thử nhanh toàn bộ luồng (gợi ý cho buổi test)

| Giờ | Ai | Làm gì |
|---|---|---|
| 09:45–10:30 | Mọi người | Đặt món (không giới hạn số quán) |
| 10:30–10:40 | | Vẫn đặt được nhưng đơn bị đánh dấu "muộn" |
| Sau 10:40 | Admin | **Quản lý → Tổng hợp đơn → Copy text gửi quán**, gạt "Đã gửi" |
| Sau khi nhận đồ | Mọi người | Trang chủ → **Gửi voucher** → chọn ảnh → app tự đọc → kiểm tra lại → **Gửi** |
| | Ai đó | **Gửi voucher hộ người khác** nếu đi đơn chung |
| 14:00 | Admin | **Quản lý → Voucher → Copy danh sách cần nhắc** → dán vào nhóm |
| Khi 1 quán đã đủ | Admin | **Quản lý → Voucher** → gạt **"Chốt sớm quán này"** → Copy / Tải ZIP gửi quán ngay, không cần chờ 18:30 (quán khác vẫn mở; gạt lại để mở) |
| Thêm QR của quán | Admin | **Quản lý → Quán → (quán)** → mục **Mã QR của quán**: tải **QR áp voucher** và **QR chuyển khoản**. Mọi người thấy ở trang **Gửi voucher**, bấm **Lưu ảnh QR** rồi quét từ thư viện ảnh trong app voucher / ngân hàng |
| Lên thực đơn từ ảnh | Admin | **Quản lý → Quán → (quán)** → **📷 Tạo / cập nhật thực đơn từ ảnh menu** → chụp ảnh menu (nhiều trang thì thêm từng ảnh) → AI đọc tên + giá + khung ảnh món → sửa tên/giá, chạm ảnh để chỉnh khung → **Lưu**. Món trùng tên được cập nhật giá; bật "Ẩn các món cũ…" nếu muốn thay hẳn menu. Cần bật AI (OPENAI_API_KEY) |
| Cho người mới vào nhóm | Admin | **Quản lý → Thành viên → Mã nhóm** → **Tạo mã nhóm** → **Chia sẻ** vào nhóm Zalo. Người mới mở app nhập mã là vào; không có mã thì admin bấm **Duyệt vào nhóm** ở người đó. Thành viên cũ không bị ảnh hưởng |
| Trước khi gửi duyệt | Admin | Kiểm tra tên đơn vị vận hành trong `miniapp/src/lib/legal.ts` (đang là "WeLoyalty", nên thay bằng tên pháp lý đầy đủ của doanh nghiệp đứng sau OA), deploy lại. Ghi mã nhóm cho người duyệt trong ghi chú phiên bản |
| Cuối ngày | Admin | Xem tab **"Cần xem"**, bấm **Sửa / Lưu & duyệt** các ảnh có cờ ⚠️ → **Tải ZIP** hoặc **Link ZIP** từng quán → gửi quán → gạt **Chốt ngày** |

Lưu ý khi thử:
- **Lần đầu bấm "Gửi voucher"**, điện thoại tải bộ đọc chữ khoảng 5MB (khoảng 10–20 giây với 4G). Các lần sau nhanh hơn, khoảng 2–3 giây.
- Nếu app không đọc được chữ thì vẫn **nhập tay** được. Mã voucher đọc từ QR nên gần như luôn đúng.
- **Tải ZIP** sẽ mở trình duyệt ngoài để tải. Nếu không mở được, dùng **Link ZIP** rồi dán vào trình duyệt trên máy tính. Link có hạn 2 giờ.

---

## Vận hành về sau

| Việc | Lệnh / cách làm |
|---|---|
| Xem log lỗi server theo thời gian thực | `cd server && npx wrangler tail` |
| Cập nhật code backend | `cd server && npx wrangler deploy` (dữ liệu giữ nguyên) |
| Cập nhật Mini App | `scripts/deploy-miniapp.sh https://lunch-time.<tên-bạn>.workers.dev` (tốn 1/60 lượt Testing mỗi tháng) |
| Thêm admin cố định | Sửa `ADMIN_ZALO_IDS` trong `server/wrangler.toml` rồi deploy lại, hoặc dùng **Quản lý → Thành viên → Cấp admin** |
| Dùng tên miền riêng (tuỳ chọn) | Cloudflare dashboard → Workers → lunch-time → Settings → Domains → thêm ví dụ `lunch.indevs.in`, rồi chạy lại bước 5 với địa chỉ mới |

## Bật đọc ảnh bằng AI (OpenAI, tuỳ chọn)

Mặc định app đọc ảnh ngay trên điện thoại (miễn phí). Muốn nhanh và chính xác hơn thì bật AI:

> **Ai được dùng AI?** Admin luôn được. Thành viên chỉ dùng AI khi admin bật trong **Quản lý → Thành viên** (công tắc "Đọc ảnh bằng AI" từng người, hoặc nút **Cho cả team dùng AI**). Người vào sau (vd khi app đã public) mặc định chỉ đọc trên điện thoại, nên key không bị người lạ dùng.

1. Tạo API key tại platform.openai.com → **API keys** (tài khoản phải nạp tiền / có billing).
2. Đặt key lên Cloudflare (dán key khi được hỏi, **không gửi key cho ai**):
   ```bash
   cd server && npx wrangler secret put OPENAI_API_KEY
   ```
3. Kiểm tra (đợi 1–3 phút): mở `API_URL/api/health` → phải thấy `"ocr":{"enabled":true,"model":"gpt-5.4-mini",…}`.
4. Theo dõi token: trong `/api/health`, mục `ocr.tokens.today` có `calls` (số lần gọi OpenAI), `input` / `output` / `total` (token thật OpenAI báo về, tính cả lần lỗi) và `avgPerCall`; `ocr.tokens.lastDays` là tổng 7 ngày gần nhất. Ngày tính theo giờ Việt Nam.
5. Thử gửi 1 ảnh voucher. Nếu `lastError` trong `/api/health` có nội dung (sai tên model, hết tiền…), app vẫn tự đọc trên máy như cũ.

Cấu hình trong `server/wrangler.toml` → `[vars]` (sửa xong chạy `npx wrangler deploy`):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `OPENAI_MODEL` | `gpt-5.4-mini` | Tên model |
| `OPENAI_REASONING_EFFORT` | `low` | Thấp = nhanh hơn; model không hỗ trợ thì tự bỏ |
| `OCR_PER_USER_DAILY` | `30` | Số ảnh AI tối đa mỗi người/ngày |
| `OCR_GLOBAL_DAILY` | `500` | Số ảnh AI tối đa cả nhóm/ngày (trần chi phí) |

Tắt AI: `npx wrangler secret delete OPENAI_API_KEY`. Ảnh gửi sang OpenAI với `store: false`.

## Nhắc giờ qua Zalo Bot (tuỳ chọn, bản beta)

Trong lúc Mini App chưa publish (chưa gửi được thông báo), máy chủ có thể nhắn nhắc giờ qua một Zalo Bot
(bot.zaloplatforms.com). Gói miễn phí: 50 người / bot, 3.000 tin / tháng.

1. Trong Zalo, tìm OA **Zalo Bot Manager** → **Tạo bot** → đặt tên bắt đầu bằng "Bot", ví dụ "Bot Lunch Time".
   Token của bot được gửi về Zalo của bạn. Không dán token vào chat hay vào file trong repo.
2. Đặt token vào máy chủ, một trong hai cách:
   - Máy tính: `cd server && npx wrangler secret put ZALO_BOT_TOKEN`
   - Điện thoại: dash.cloudflare.com → Workers & Pages → **lunch-time** → Settings → Variables and Secrets →
     **Add** → Type **Secret**, tên `ZALO_BOT_TOKEN`, dán token → **Deploy**.
3. Trong vòng 5 phút (08:00–19:55), cron tự cài webhook `PUBLIC_URL/bot/webhook` (khoá bí mật của webhook
   được suy ra từ token). Kiểm tra: `/api/health` → `bot.connected: true`. Có thể đổi tên bot hiển thị
   cho mọi người trong app: **Quản lý** → thẻ **Zalo Bot nhắc giờ**.
4. Mỗi người: **Tôi** → **Nhắc giờ qua Zalo** → **Lấy mã kết nối** → gửi mã cho bot trên Zalo.
5. Admin bấm **Gửi thử cho tôi** để kiểm tra.

Cron chạy mỗi 5 phút từ 08:00 đến 19:55 (giờ Việt Nam). Mỗi đợt, mỗi người nhận tối đa 1 tin cho mỗi loại:
mở đặt cơm (nếu chưa đặt), 15 phút trước giờ chốt (nếu vẫn chưa đặt), nhắc gửi voucher (từ giờ "nhắc"
đến hạn voucher, nếu đơn chưa đủ). Giới hạn tin mỗi tháng của app: `BOT_MONTHLY_LIMIT` trong `wrangler.toml`.
Người dùng nhắn **TẮT** / **BẬT** cho bot, hoặc dùng công tắc trong mục Tôi.

## Xử lý sự cố

| Hiện tượng | Nguyên nhân hay gặp | Cách xử lý |
|---|---|---|
| App báo **"Không kết nối được máy chủ"** | `VITE_API_URL` sai, hoặc chưa deploy lại Mini App | Mở `API_URL/api/health` trên trình duyệt; chạy lại bước 5 |
| App báo **"Phiên đăng nhập Zalo không hợp lệ"** | Sai `ZALO_APP_SECRET` | Làm lại bước 4 với khoá đúng (copy lại từ developers.zalo.me) |
| Trang trắng / "Trang này không tìm thấy" trong Zalo | Tài khoản chưa là tester, hoặc đang mở bản cũ | Mời lại bằng link tester; mở QR của bản mới nhất |
| Tab **Quản lý** không hiện | Người khác đã mở app trước bạn nên thành admin đầu tiên | Nhờ họ vào **Thành viên → Cấp admin** cho bạn, hoặc thêm Zalo ID của bạn vào `ADMIN_ZALO_IDS` rồi deploy lại |
| "Ứng dụng đang trong giai đoạn phát triển" | Mở bằng lối tắt màn hình chính / thẻ chia sẻ: chúng luôn trỏ bản **chính thức**, mà app chưa phát hành | Xoá lối tắt; mở bằng QR/link bản Testing mới nhất (ghim QR trong nhóm) |
| "This page is not found or invalid" (khung "Zalo App") | Tài khoản chưa là tester: link mời quá 30 phút / chưa bấm chấp nhận / mở bằng Safari | Tạo link mời mới, bấm ngay trong Zalo, rồi mở QR bản Testing |
| Báo "Voucher … đã được … gửi trước đó" | Mã voucher bị gửi lặp | Đúng như thiết kế. Admin xem lại nếu nghi ngờ |
| Báo sai quán | Ảnh voucher có tên quán khác quán của đơn | Kiểm tra lại đơn; nếu app đọc nhầm thì nhờ admin thêm ảnh hộ |

## Chạy thử trên máy (không cần Cloudflare)

```bash
cd server && npm run cf:dev
```
Lệnh này chạy Worker và Durable Object ngay trên máy, tại http://127.0.0.1:8788, ở chế độ dev đăng nhập giả lập.

Mở một terminal khác:
```bash
cd miniapp && VITE_API_URL=http://127.0.0.1:8788 npx vite . --port 3001
```
Mở http://localhost:3001; tab **Tôi** có nút đổi người dùng giả lập.
