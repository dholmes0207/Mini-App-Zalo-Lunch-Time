# Ghi chép nghiệp vụ đã chốt

> Nguồn để viết PRD. Cập nhật theo trao đổi với chủ dự án. Mục đích: **dùng thật**, lâu dài cho nhóm.

## Nền tảng (2026-12-03)
- Zalo Mini App, chạy bản **Testing**; người dùng được mời qua **link mời tester** (1 link dùng chung, hạn 30 phút).
- Danh tính = **user ID Zalo** (getUserInfo). Không cần mật khẩu.
- Chi tiết: [spike-zalo-tester.md](spike-zalo-tester.md)

## Quán & thực đơn
- Mỗi quán có **thực đơn cố định kèm giá** (menu của quán), ít khi thay đổi; admin thêm/bớt món được.
- Admin **thêm quán mới** khi có liên hệ; **ẩn/mở** quán và món.
- Mỗi ngày admin chọn các quán mở bán (thường 2–4 quán).
- Khi đặt món, **mọi người** (không chỉ admin) thấy số người đã đặt, tên người đặt và **món từng người đặt** ở mỗi quán, để xem theo (không hiện giá, số tiền hay ghi chú của người khác).

## Đặt món
- Mỗi người đặt **bao nhiêu quán cũng được** (bỏ giới hạn 2 quán từ 13/12/2026), mỗi quán là 1 đơn; nhiều món, số lượng tùy ý, có ghi chú. App tự tính tổng tiền.
- Khung giờ mặc định **09:45 → 10:30**, **gia hạn tới 10:40** (đơn sau 10:30 đánh dấu "muộn"); sau 10:40 **khóa hẳn**. Admin chỉnh được giờ từng ngày.
- Trước giờ đóng người dùng được sửa/hủy. Sau giờ đóng chỉ **admin** sửa, có ghi lịch sử.
- Có thể nhiều admin; admin đặt món như người dùng thường. Quyền admin lưu trong app (không dựa vào vai trò Zalo).
- **Nhắc admin** khi đến giờ đi đơn.

## Tổng hợp & gửi quán
- Danh sách đơn theo quán, nút **Copy text** để dán vào Zalo + **xuất Excel**.
- Chia sẻ / copy có **2 chế độ**: **gửi quán** (ẩn tên người đặt, chỉ món + ghi chú) và **vào nhóm** (có tên).

## Voucher
- Là **e-voucher công ty cấp cho CBNV**, "thanh toán 100% giá trị hóa đơn".
- **Mệnh giá: chỉ 50.000đ và 10.000đ.**
- Một ảnh chụp "Áp dụng voucher thành công" chứa: mệnh giá, **số lượt sử dụng** (vd 2 lượt × 10k gộp trong 1 ảnh), mã voucher (có QR), **thời điểm sử dụng**, **tên quán**.
- **Giá đơn:** 50k–150k → thường cần **nhiều voucher** (vd 60k = 50k + 10k; 70k = 50k + 2×10k).
- **Thừa:** được phép, **không hoàn lại**.
- **Thiếu:** bù bằng
  - **voucher gửi hộ**: người B tải voucher lên và chọn "gửi cho đơn của A";
  - hoặc **chuyển khoản cho quán**, rồi tải **ảnh chuyển khoản** lên như voucher.
- Voucher (kể cả gửi hộ) **phải đúng tên quán của đơn**.
- Trạng thái đơn: Chưa gửi → Thiếu X đ → Đủ → Thừa.
- **Gom voucher theo quán (13/12/2026):** không bắt mỗi người tự đủ nữa. Chỉ cần **tổng voucher + chuyển khoản của cả quán ≥ tổng đơn của quán**; người thừa bù cho người thiếu. App hiện "quán còn thiếu X đ" cho mọi người, kể cả người không đặt quán đó, để ai cũng nộp hộ được. Nhắc gửi voucher chỉ cho quán còn thiếu.
- Gửi được **nhiều ảnh một lần** (tối đa 10), mỗi ảnh vẫn được đọc và kiểm tra riêng.
- **Đọc ảnh tự động ngay từ giai đoạn 1**: app đọc mã (QR), mệnh giá, số lượt, quán, thời gian → điền sẵn, **người dùng xác nhận/sửa**. Dùng mã voucher để chặn gửi trùng.
- Hạn chót gửi **18:30**; **nhắc từ 14:00**. Sau giờ hạn vẫn nhận nhưng đánh dấu "muộn".
- Được xóa/thay ảnh cho tới khi **admin chốt đơn** trong ngày; sau đó khóa.
- Danh sách nhắc chỉ gồm **người có đặt đơn** mà chưa gửi/còn thiếu (người không đặt hôm đó không bị liệt kê).
- Tải **ZIP ảnh theo quán**: `QuanA_2026-12-03.zip` → `TenNguoi_MaDon.jpg`.
- **Ảnh tự xóa sau 3 ngày**; giữ dữ liệu đơn và kết quả đọc ảnh. (Quán luôn kiểm tra cuối ngày nên 3 ngày là dư.)

## Thống kê & thông báo
- Thống kê: số suất theo quán/tháng, lịch sử từng người, tỉ lệ gửi voucher đúng hạn, món phổ biến.
- Giai đoạn 1: nhắc trong app + admin copy danh sách dán vào nhóm Zalo. Giai đoạn 2: thông báo tự động qua OA chung của Zalo Mini App (cần tìm hiểu).

## Ý tưởng tương lai
- **Tài khoản cho quán** để quán tự xem/nhận đơn và ảnh voucher.

## Spike đọc ảnh voucher (2026-12-03)
Thử local bằng `jsQR` + `tesseract.js` (tiếng Việt) trên ảnh voucher iOS:
- QR → mã voucher: ✅ chính xác.
- Mệnh giá, thời gian, ngày, tên quán: ✅ chính xác (~2–3 giây/ảnh).
- "Số lượt sử dụng": ❌ bỏ sót trên ảnh iOS (chữ nằm trong ô màu) → cần tiền xử lý tốt hơn hoặc để người dùng xác nhận.
- Ảnh chụp lồng (ảnh trong ảnh) đọc kém, nhưng thực tế người dùng gửi ảnh chụp màn hình trực tiếp.
