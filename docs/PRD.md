# PRD – Lunch Time Team

**Zalo Mini App đặt cơm trưa và quản lý voucher nội bộ**

| | |
|---|---|
| Phiên bản | v1.0 |
| Ngày | 03/12/2026 |
| Trạng thái | **Đã duyệt** (03/12/2026). Câu hỏi mở Q1–Q8 lấy theo đề xuất |
| Tài liệu liên quan | [business-decisions.md](business-decisions.md), [spike-zalo-tester.md](spike-zalo-tester.md) |

> Các chỗ đánh dấu 🟡 đã được chốt theo phương án đề xuất khi duyệt v1.0.

---

## Mục lục
1. [Bối cảnh và mục tiêu](#1-bối-cảnh-và-mục-tiêu)
2. [Phạm vi](#2-phạm-vi)
3. [Người dùng và vai trò](#3-người-dùng-và-vai-trò)
4. [Nền tảng và ràng buộc](#4-nền-tảng-và-ràng-buộc)
5. [Dòng thời gian một ngày](#5-dòng-thời-gian-một-ngày)
6. [Yêu cầu chức năng](#6-yêu-cầu-chức-năng)
7. [Quy tắc nghiệp vụ](#7-quy-tắc-nghiệp-vụ)
8. [Danh sách màn hình](#8-danh-sách-màn-hình)
9. [Dữ liệu (sơ bộ)](#9-dữ-liệu-sơ-bộ)
10. [Yêu cầu phi chức năng](#10-yêu-cầu-phi-chức-năng)
11. [Kiến trúc đề xuất (sơ bộ)](#11-kiến-trúc-đề-xuất-sơ-bộ)
12. [Lộ trình theo giai đoạn](#12-lộ-trình-theo-giai-đoạn)
13. [Tiêu chí thành công](#13-tiêu-chí-thành-công)
14. [Rủi ro và câu hỏi mở](#14-rủi-ro-và-câu-hỏi-mở)

---

## 1. Bối cảnh và mục tiêu

### 1.1 Hiện trạng
- Nhóm khoảng 20–30 người đặt cơm trưa hằng ngày qua **nhóm Zalo**. Mỗi ngày có 2–4 quán để chọn, và mọi người chọn bằng **Poll** của Zalo.
- Thanh toán bằng **e-voucher công ty cấp cho CBNV**, gồm hai mệnh giá 50.000đ và 10.000đ. Sau khi nhận đồ, mỗi người chụp màn hình *"Áp dụng voucher thành công"* rồi gửi vào nhóm.
- Người phụ trách (admin) phải gom ảnh, phân loại theo quán, đối chiếu xem ai thiếu, rồi gửi cho từng quán vào cuối ngày. Quán kiểm tra voucher vào cuối ngày.

### 1.2 Vấn đề
- Tổng hợp đơn và phân loại ảnh bằng tay rất mất thời gian, dễ nhầm.
- Khó biết **ai chưa gửi voucher**, **ai gửi thiếu tiền**, ai gửi nhầm quán.
- Poll không có món, số lượng, ghi chú hay giá tiền.

### 1.3 Mục tiêu
| # | Mục tiêu |
|---|---|
| G1 | Mỗi người tự đặt món (quán, món, số lượng, ghi chú) trong khung giờ quy định. |
| G2 | Hệ thống **tự tổng hợp đơn theo quán**, admin copy và gửi cho quán chỉ bằng một thao tác. |
| G3 | Người dùng tải ảnh voucher lên. Hệ thống **tự đọc ảnh**, tự gắn vào đúng đơn và đúng quán, rồi tự tính đủ hay thiếu. |
| G4 | Admin thấy ngay ai chưa gửi hoặc còn thiếu, và **tải ZIP ảnh theo quán** để gửi quán. |
| G5 | Vẫn giữ **nhóm Zalo** làm kênh trao đổi chính. |

---

## 2. Phạm vi

### 2.1 Trong phạm vi (giai đoạn 1 – MVP)
- Vào app bằng tài khoản Zalo, theo cơ chế tester của Mini App.
- Quản lý quán và thực đơn (có giá).
- Mở đợt đặt món theo ngày, tự đóng theo giờ.
- Đặt, sửa, huỷ đơn. Mỗi người đặt bao nhiêu quán cũng được (mỗi quán một đơn).
- Tổng hợp đơn theo quán, copy text và xuất Excel.
- Tải ảnh voucher hoặc ảnh chuyển khoản, **tự đọc ảnh** (OCR và QR), người dùng xác nhận lại.
- Gửi voucher hộ người khác cùng quán.
- Theo dõi trạng thái voucher (đủ, thiếu, thừa, chưa gửi), copy danh sách cần nhắc.
- Admin chốt ngày, tải ZIP ảnh theo quán.
- Tự xoá ảnh sau 3 ngày.
- Thống kê cơ bản.

### 2.2 Ngoài phạm vi (giai đoạn 1)
- Thông báo đẩy tự động qua Zalo (OA/ZNS): làm ở giai đoạn 2.
- Tài khoản cho quán: làm ở giai đoạn 3.
- Thanh toán online trong app.
- Phát hành công khai trên Mini App Store, vì việc này cần xác thực doanh nghiệp (KYB).

---

## 3. Người dùng và vai trò

| Vai trò | Là ai | Quyền chính |
|---|---|---|
| **Người dùng** | Thành viên nhóm đặt cơm | Đặt, sửa, huỷ đơn của mình; tải voucher cho đơn của mình hoặc gửi hộ; xem lịch sử của mình |
| **Admin** | Người đi đơn (có thể nhiều người) | Mọi quyền của Người dùng, cộng thêm: quản lý quán và món, mở và đóng đợt, sửa đơn sau giờ đóng, xem tổng hợp, chốt ngày, xuất file, thống kê, quản lý thành viên |
| **Owner** | Chủ Mini App trên Zalo | Deploy app, mời tester. Đây là vai trò **trên Zalo**, tách biệt với vai trò trong app |
| *Quán* (giai đoạn 3) | Nhân viên quán | Xem đơn và voucher của quán mình |

- Vai trò **Admin trong app** do app tự quản lý, **không** dựa vào vai trò trên console Zalo.
- Người được mời làm tester mở app lần đầu sẽ được tạo tài khoản với vai trò Người dùng. 🟡 Cần xác nhận: có cần admin **duyệt** người mới trước khi họ được đặt món không? Đề xuất: **không cần**, vì chỉ người có link mời mới vào được app.

---

## 4. Nền tảng và ràng buộc

Các ràng buộc dưới đây đã được kiểm tra thực tế ngày 03/12/2026, chi tiết trong [spike-zalo-tester.md](spike-zalo-tester.md).

| Ràng buộc | Ảnh hưởng |
|---|---|
| App chạy ở bản **Testing**, chưa phát hành vì chưa có KYB | Chỉ tester mở được. App không hiện khi tìm kiếm, mọi người vào bằng link hoặc QR |
| Mời tester bằng **link chung có hạn 30 phút** | Khi có người mới: admin tạo link rồi dán vào nhóm |
| **Chưa biết giới hạn số tester** | Rủi ro nếu nhóm lớn lên, xem mục R1 |
| Deploy bản Testing tối đa **60 lần/tháng** | Phải gom thay đổi rồi mới deploy |
| Gói app tối đa **10MB**, mỗi file tối đa 3MB | Đọc ảnh (OCR) phải chạy ở **backend** |
| Không có OA đã xác thực | **Không gửi được thông báo đẩy** ở giai đoạn 1 |
| `getUserInfo` trả về **ID riêng cho từng người**, cùng tên và ảnh đại diện | Dùng làm danh tính, không cần mật khẩu |
| `chooseImage` chạy được trên tài khoản tester | Tải ảnh voucher được |

---

## 5. Dòng thời gian một ngày

Tất cả mốc giờ theo **giờ Việt Nam (Asia/Ho_Chi_Minh)**. Admin chỉnh được từng ngày.

| Giờ | Sự kiện | Ai làm |
|---|---|---|
| Trước 09:45 | Admin chọn các quán mở hôm nay và bấm **Mở đợt** (hoặc hẹn giờ mở) rồi dán link app vào nhóm Zalo | Admin |
| **09:45** | Bắt đầu nhận đơn | Hệ thống |
| 09:45 – 10:30 | Mọi người đặt, sửa, huỷ đơn | Người dùng |
| **10:30** | Hết giờ chính thức. Từ đây đến 10:40, đơn mới hoặc sửa bị đánh dấu **"muộn"** | Hệ thống |
| **10:40** | **Khoá đơn.** Người dùng không đặt hay sửa được nữa | Hệ thống |
| Từ 10:40 | Admin xem tổng hợp, **copy text hoặc xuất Excel** rồi gửi từng quán. App nhắc admin đã tới giờ đi đơn | Admin |
| Trưa | Nhận đồ, áp voucher ở app voucher của công ty | Người dùng |
| Từ khi khoá đơn | Mở chức năng **tải voucher** | Người dùng |
| **14:00** | Bắt đầu **nhắc** những người có đơn mà chưa gửi hoặc còn thiếu, bằng banner trong app và danh sách để admin copy | Hệ thống, Admin |
| **18:30** | Hạn chót gửi voucher. Gửi sau giờ này vẫn nhận nhưng bị đánh dấu **"muộn"** | Hệ thống |
| Cuối ngày | Admin kiểm tra, **chốt ngày** (khoá voucher), **tải ZIP theo quán** rồi gửi quán | Admin |
| +3 ngày | **Tự xoá ảnh.** Vẫn giữ dữ liệu đơn và thông tin đã đọc từ ảnh | Hệ thống |

---

## 6. Yêu cầu chức năng

Mức ưu tiên: **P0** = bắt buộc cho MVP, **P1** = nên có trong MVP, **P2** = để sau.

### 6.1 Vào app và tài khoản
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-AUTH-01 | Mở app thì tự nhận diện người dùng qua Zalo (ID, tên, ảnh đại diện). Lần đầu Zalo hỏi người dùng có cho phép không | P0 |
| F-AUTH-02 | Backend **xác minh danh tính** với Zalo (access token) chứ không tin ID do app gửi lên | P0 |
| F-AUTH-03 | Người dùng có thể đặt **tên hiển thị** riêng (mặc định lấy tên Zalo). Tên này dùng trong danh sách đơn và tên file ảnh | P1 |
| F-AUTH-04 | Admin xem danh sách thành viên, cấp hoặc thu quyền Admin, khoá thành viên đã nghỉ | P0 |

### 6.2 Quán và thực đơn (Admin)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-REST-01 | Thêm, sửa quán: tên, **tên như in trên voucher** (để so khớp OCR), số liên hệ hoặc Zalo, ghi chú | P0 |
| F-REST-02 | Thêm, sửa, xoá món: tên, **giá**, mô tả ngắn, (tuỳ chọn) ảnh | P0 |
| F-REST-03 | Ẩn hoặc hiện **quán** và **từng món**. Món bị ẩn không hiện khi đặt nhưng vẫn giữ trong lịch sử | P0 |
| F-REST-04 | Sắp xếp thứ tự món và nhóm món (ví dụ Món chính, Thêm) | P2 |

### 6.3 Đợt đặt món theo ngày (Admin)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-ROUND-01 | Tạo đợt cho một ngày: chọn **các quán mở** hôm đó (thường 2–4 quán) | P0 |
| F-ROUND-02 | Giờ mặc định là **mở 09:45, hết giờ 10:30, khoá 10:40**, hạn voucher **18:30**, nhắc từ **14:00**. Chỉnh được cho từng ngày | P0 |
| F-ROUND-03 | Mở ngay hoặc **hẹn giờ mở**. Hệ thống **tự khoá** đúng giờ mà không cần ai bấm | P0 |
| F-ROUND-04 | Admin **gia hạn** hoặc **mở lại** đợt trong trường hợp đặc biệt, có ghi lịch sử | P1 |
| F-ROUND-05 | Ngày không có đợt (nghỉ lễ, cuối tuần) thì app hiện "Hôm nay không đặt cơm" | P0 |
| F-ROUND-06 | Nút **"Copy link app"** để dán vào nhóm Zalo | P1 |

### 6.4 Đặt món (Người dùng)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-ORDER-01 | Xem các quán mở hôm nay cùng thực đơn và giá | P0 |
| F-ORDER-02 | Chọn món và số lượng, ghi chú cho từng món hoặc cả đơn. App **tự tính tổng tiền** | P0 |
| F-ORDER-03 | ~~Tối đa 2 quán mỗi ngày~~ → **không giới hạn số quán** (13/12/2026). Mỗi quán là một **đơn riêng** | P0 |
| F-ORDER-04 | Sửa hoặc huỷ đơn **trước giờ khoá**. Đơn tạo hoặc sửa trong khoảng 10:30–10:40 bị đánh dấu **muộn** | P0 |
| F-ORDER-05 | Sau giờ khoá: người dùng chỉ xem. **Admin** sửa được và mọi thay đổi được ghi lịch sử | P0 |
| F-ORDER-06 | Màn hình "Đơn của tôi hôm nay": đơn, tổng tiền, trạng thái voucher, số tiền còn thiếu | P0 |
| F-ORDER-07 | Đặt lại nhanh từ đơn cũ ("như hôm trước") | P2 |

### 6.5 Tổng hợp và gửi quán (Admin)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-SUM-01 | Tổng hợp **theo quán**: số suất từng món, tổng số đơn, tổng tiền | P0 |
| F-SUM-02 | Chi tiết theo người: tên, món, số lượng, ghi chú, có cờ "muộn" | P0 |
| F-SUM-03 | Nút **Copy text** theo mẫu bên dưới để dán vào Zalo | P0 |
| F-SUM-04 | **Xuất Excel**: một sheet cho mỗi quán | P1 |
| F-SUM-05 | Đánh dấu "đã gửi đơn cho quán" theo từng quán | P1 |

Mẫu text (🟡 Cần xác nhận: quán có cần **danh sách theo tên người** để ghi lên hộp không?):
```
🍱 Quán A – 03/12/2026
Cơm gà x5
Bún bò x3
Tổng: 8 suất

Chi tiết:
- Nam: Cơm gà x1 (ít cơm)
- Lan: Bún bò x1, Cơm gà x1
...
```

### 6.6 Gửi voucher (Người dùng)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-VOU-01 | Chức năng tải voucher mở **từ lúc khoá đơn**, cho các đơn của ngày hôm đó | P0 |
| F-VOU-02 | Chọn hoặc chụp ảnh. Có thể tải **nhiều ảnh cho một đơn** | P0 |
| F-VOU-03 | **Tự đọc ảnh** (backend): **mã voucher** (từ QR), **mệnh giá** (50k/10k), **số lượt**, **tên quán**, **ngày giờ sử dụng** | P0 |
| F-VOU-04 | Hiện kết quả đọc thành **form điền sẵn**. Người dùng kiểm tra, **sửa nếu sai**, rồi bấm xác nhận. Trường đọc không ra thì bắt buộc tự nhập | P0 |
| F-VOU-05 | Giá trị của một ảnh = mệnh giá × số lượt (ví dụ 10k × 2 = 20k) | P0 |
| F-VOU-06 | **Gửi hộ:** khi tải lên, người dùng chọn "Cho đơn của tôi" hoặc "Gửi hộ" rồi chọn người có **đơn cùng quán trong ngày** | P0 |
| F-VOU-07 | **Chuyển khoản bù:** loại ảnh "Chuyển khoản cho quán". Người dùng nhập số tiền, ảnh đi cùng bộ voucher của quán đó. Bản đầu **không đọc ảnh chuyển khoản**, admin đối chiếu bằng mắt | P0 |
| F-VOU-08 | Xoá hoặc thay ảnh của mình cho tới khi **admin chốt ngày** | P0 |
| F-VOU-09 | Xem trạng thái của từng đơn: Chưa gửi, Thiếu X đ, Đủ, Thừa X đ (không hoàn lại) | P0 |
| F-VOU-10 | Từ 14:00, banner nhắc trên trang chủ nếu có đơn chưa đủ | P1 |

### 6.7 Kiểm tra voucher tự động
Các kiểm tra dưới đây dựa trên kết quả đọc ảnh và thông tin người dùng đã xác nhận.

| ID | Kiểm tra | Xử lý |
|---|---|---|
| F-CHK-01 | **Mã voucher đã được gửi trước đó** (kể cả của ngày khác) | **Chặn**, báo "Voucher này đã được gửi bởi … ngày …" |
| F-CHK-02 | **Tên quán trên voucher khác quán của đơn** | **Chặn**, báo sai quán. Nếu không đọc được tên quán thì cho gửi nhưng gắn cờ ⚠️ để admin xem |
| F-CHK-03 | **Ngày sử dụng khác ngày của đơn** | Cho gửi nhưng gắn cờ ⚠️ 🟡 Cần xác nhận: có nên chặn luôn không? |
| F-CHK-04 | Mệnh giá không phải 50k hoặc 10k | Chặn, yêu cầu nhập lại |
| F-CHK-05 | Ảnh không phải voucher (không đọc ra QR và không có chữ "voucher") | Cảnh báo. Người dùng có thể chuyển sang loại "Chuyển khoản" |

### 6.8 Theo dõi, chốt ngày và xuất ảnh (Admin)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-ADM-01 | Bảng theo ngày: mỗi đơn có giá, đã gửi, chênh lệch, trạng thái, cờ ⚠️, cờ muộn. Lọc được theo quán và trạng thái | P0 |
| F-ADM-02 | **Chỉ liệt kê người có đặt đơn.** Người không đặt hôm đó không xuất hiện | P0 |
| F-ADM-03 | Nút **"Copy danh sách cần nhắc"**: người có đơn mà chưa gửi hoặc còn thiếu, kèm số tiền thiếu, để dán vào nhóm Zalo | P0 |
| F-ADM-04 | Xem ảnh gốc và kết quả đọc. Admin **sửa** kết quả đọc hoặc **duyệt** các ảnh bị gắn cờ | P0 |
| F-ADM-05 | **Chốt ngày:** khoá mọi voucher của ngày, người dùng không sửa hay xoá được nữa | P0 |
| F-ADM-06 | **Tải ZIP theo quán:** `TenQuan_2026-12-03.zip` chứa các file `TenNguoi_MaDon_1.jpg`... (gồm cả ảnh chuyển khoản) | P0 |
| F-ADM-07 | Kèm theo ZIP (hoặc copy text) một **bảng tóm tắt cho quán**: số voucher 50k và 10k, tổng tiền voucher, tổng chuyển khoản | P1 |
| F-ADM-08 | Nhắc admin trong app: "Đã khoá đơn, hãy gửi đơn cho quán" và "Cuối ngày: chốt và gửi voucher" | P1 |

### 6.9 Lưu trữ ảnh
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-STO-01 | Nén ảnh khi tải lên (cạnh dài khoảng 1600px, JPEG) | P0 |
| F-STO-02 | **Tự xoá ảnh sau 3 ngày** tính từ ngày đặt. Giữ dữ liệu đơn, mã voucher, mệnh giá, quán, thời gian | P0 |
| F-STO-03 | Trên giao diện, ảnh đã xoá hiện "Ảnh đã hết hạn lưu trữ" | P1 |

### 6.10 Thống kê (Admin)
| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| F-STAT-01 | Số suất và tổng tiền **theo quán, theo tháng** | P1 |
| F-STAT-02 | Lịch sử đặt của **từng người** | P1 |
| F-STAT-03 | Tỉ lệ gửi voucher đúng hạn, số đơn còn thiếu | P1 |
| F-STAT-04 | Món phổ biến nhất | P2 |
| F-STAT-05 | Người dùng xem lịch sử đặt và chi tiêu của chính mình | P1 |

---

## 7. Quy tắc nghiệp vụ

| ID | Quy tắc |
|---|---|
| BR-01 | Mỗi đơn **một quán**, không được 2 đơn cùng một quán; số quán mỗi ngày không giới hạn. |
| BR-02 | Chỉ đặt được những quán và món đang mở trong đợt của ngày. |
| BR-03 | Giá món được **ghi lại vào đơn tại thời điểm đặt**. Đổi giá sau đó không làm đơn cũ thay đổi. |
| BR-04 | Từ lúc mở đến 10:30 thì đơn bình thường. Từ 10:30 đến 10:40 thì đơn **muộn**. Sau 10:40 thì **khoá**, chỉ admin được sửa. |
| BR-05 | Mệnh giá voucher hợp lệ: **50.000đ** và **10.000đ**. |
| BR-06 | Voucher **gom theo quán**: Đã gửi của quán = Σ(mệnh giá × số lượt) + Σ(tiền chuyển khoản) của mọi ảnh gửi cho quán đó trong ngày, ai gửi cũng được. |
| BR-07 | Trạng thái tính theo **cả quán**: chưa có ảnh thì **Chưa gửi**. Đã gửi < tổng đơn quán thì **Thiếu**. Bằng thì **Đủ**. Lớn hơn thì **Thừa** (không hoàn lại). |
| BR-08 | Voucher phải **đúng quán của đơn**, kể cả voucher gửi hộ. |
| BR-09 | Mỗi **mã voucher chỉ được gửi một lần** trong toàn hệ thống. |
| BR-10 | Ai cũng nộp hộ được cho một quán còn thiếu trong ngày, kể cả người không đặt quán đó. |
| BR-11 | Ảnh gửi sau **18:30** bị đánh dấu **muộn** nhưng vẫn được nhận cho tới khi admin chốt ngày. |
| BR-12 | Sau khi **chốt ngày**, mọi dữ liệu voucher của ngày đó bị khoá. Chỉ admin mở lại được, và có ghi lịch sử. |
| BR-13 | Ảnh bị xoá sau **3 ngày**. Dữ liệu chữ được giữ lại vô thời hạn. |
| BR-14 | Mọi thao tác admin sửa đơn hoặc voucher của người khác đều được ghi **lịch sử** (ai sửa, lúc nào, sửa gì). |

---

## 8. Danh sách màn hình

### 8.1 Người dùng
| Màn hình | Nội dung chính |
|---|---|
| **Trang chủ – Hôm nay** | Trạng thái đợt (chưa mở, đang mở còn X phút, đã khoá, không đặt hôm nay), các đơn của tôi, banner nhắc voucher |
| **Chọn quán** | Các quán mở hôm nay, nhãn "đã đặt" |
| **Thực đơn và giỏ** | Danh sách món kèm giá, chọn số lượng, ghi chú, tổng tiền, nút đặt hoặc cập nhật |
| **Chi tiết đơn** | Món, tổng tiền, trạng thái voucher, danh sách ảnh đã gửi, nút tải voucher |
| **Tải voucher** | Chọn ảnh, đang đọc, form điền sẵn (mã, mệnh giá, số lượt, quán, ngày), chọn "của tôi" hoặc "gửi hộ", xác nhận |
| **Lịch sử** | Các ngày trước: đơn, tiền, trạng thái voucher |
| **Hồ sơ** | Tên hiển thị |

### 8.2 Admin (nằm chung trong app, có thêm tab "Quản lý")
| Màn hình | Nội dung chính |
|---|---|
| **Bảng điều khiển hôm nay** | Đồng hồ đếm giờ khoá, số đơn theo quán, các việc cần làm (gửi đơn, nhắc voucher, chốt ngày) |
| **Tạo hoặc sửa đợt** | Chọn quán, giờ mở, khoá, hạn voucher |
| **Tổng hợp đơn** | Theo quán, copy text, Excel, đánh dấu đã gửi |
| **Theo dõi voucher** | Bảng trạng thái, lọc, xem ảnh, duyệt cờ ⚠️, copy danh sách nhắc |
| **Chốt và xuất** | Chốt ngày, tải ZIP theo quán, tóm tắt cho quán |
| **Quán và thực đơn** | Danh sách quán, món, ẩn hiện, giá |
| **Thành viên** | Danh sách, cấp quyền admin, khoá thành viên |
| **Thống kê** | Biểu đồ theo quán, tháng, người |

---

## 9. Dữ liệu (sơ bộ)

| Bảng | Trường chính |
|---|---|
| `users` | id, zalo_user_id (duy nhất), zalo_name, display_name, avatar_url, role (`user`/`admin`), status (`active`/`blocked`), created_at |
| `restaurants` | id, name, voucher_name (tên như in trên voucher, dùng để so khớp OCR), contact, note, is_active |
| `menu_items` | id, restaurant_id, name, price, description, image_url, is_active, sort_order |
| `rounds` (đợt theo ngày) | id, date (duy nhất), open_at, soft_close_at, hard_close_at, voucher_deadline_at, remind_from_at, status (`scheduled`/`open`/`locked`/`finalized`), finalized_by, finalized_at |
| `round_restaurants` | round_id, restaurant_id |
| `orders` | id, round_id, user_id, restaurant_id, total_amount, note, is_late, status (`active`/`cancelled`), created_at, updated_at. Ràng buộc duy nhất (round_id, user_id, restaurant_id) |
| `order_items` | id, order_id, menu_item_id, name_snapshot, price_snapshot, quantity, note |
| `payments` (ảnh voucher hoặc chuyển khoản) | id, order_id (đơn được tính), submitted_by (người tải lên), type (`voucher`/`transfer`), voucher_code (duy nhất, có thể null), denomination, uses_count, amount, ocr_restaurant_name, ocr_used_at, ocr_raw_text, ocr_confidence, flags (sai ngày, không đọc được quán...), is_late, image_path, image_deleted_at, created_at |
| `audit_logs` | id, actor_id, action, entity, entity_id, before, after, created_at |

---

## 10. Yêu cầu phi chức năng

| ID | Yêu cầu |
|---|---|
| NFR-01 | **Ổn định giờ cao điểm** (09:45–10:40): 30 người thao tác cùng lúc, phản hồi dưới 1 giây. |
| NFR-02 | **Giờ giấc:** mọi mốc giờ tính bằng giờ **server** theo Asia/Ho_Chi_Minh, không dựa vào đồng hồ điện thoại. |
| NFR-03 | **Đọc ảnh:** trả kết quả trong khoảng 5 giây mỗi ảnh. Đọc lỗi thì vẫn cho người dùng tự nhập. |
| NFR-04 | **Bảo mật:** backend xác minh người dùng qua Zalo. API kiểm tra quyền admin. Khoá bí mật của Zalo App chỉ nằm ở backend. |
| NFR-05 | **Riêng tư:** ảnh voucher chỉ người gửi, chủ đơn và admin xem được. Ảnh tự xoá sau 3 ngày. |
| NFR-06 | **Chi phí:** hướng tới **0đ hoặc rất thấp** mỗi tháng (gói miễn phí hoặc VPS nhỏ). |
| NFR-07 | **Sao lưu:** sao lưu cơ sở dữ liệu tự động mỗi ngày. |
| NFR-08 | **Dễ chuyển nền tảng:** tách riêng phần đăng nhập để sau này có thể làm thêm bản Web App nếu vượt giới hạn tester hoặc Zalo đổi chính sách. |
| NFR-09 | **Giao diện:** tiếng Việt, tối ưu cho điện thoại, chừa khoảng an toàn (safe-area) ở mép trên. |

---

## 11. Kiến trúc đề xuất (sơ bộ)

> Sẽ chốt ở bước thiết kế kỹ thuật, sau khi PRD được duyệt.

```
[Zalo Mini App]  React + ZaUI (đã có khung trong miniapp/)
      │  HTTPS (Zalo access token)
      ▼
[Backend API]  Node.js
      ├── Postgres         – dữ liệu
      ├── Object storage   – ảnh voucher (tự xoá sau 3 ngày)
      ├── Bộ hẹn giờ       – mở, khoá đợt, dọn ảnh
      └── Bộ đọc ảnh       – jsQR (mã) + Tesseract tiếng Việt (chữ)
```

- Đã thử đọc ảnh voucher thật: mã, mệnh giá, ngày giờ và tên quán đều đọc **chính xác**. Riêng **số lượt** bị sót trên ảnh iOS, cần cải thiện thêm hoặc để người dùng tự xác nhận (xem [business-decisions.md](business-decisions.md)).
- Phương án dự phòng nếu Tesseract không đủ chính xác: dùng dịch vụ AI đọc ảnh (có phí nhỏ). Sẽ đánh giá khi có thêm ảnh mẫu.
- Domain của backend phải được khai báo trong cấu hình Mini App trên console Zalo.

---

## 12. Lộ trình theo giai đoạn

| Giai đoạn | Nội dung |
|---|---|
| **1 – MVP** | Toàn bộ yêu cầu P0 và P1 ở mục 6 |
| **2** | Thông báo tự động qua Zalo (OA chung của Mini App, cần tìm hiểu), đọc ảnh chuyển khoản, cải thiện độ chính xác đọc ảnh, đặt lại từ đơn cũ |
| **3** | Tài khoản cho quán: quán tự xem đơn và voucher của mình |

Đề xuất chia nhỏ giai đoạn 1 để sớm dùng thật:
1. **1a:** vào app, quán và thực đơn, đợt theo ngày, đặt món, tổng hợp và copy text. *Thay được Poll ngay.*
2. **1b:** tải voucher, đọc ảnh, gửi hộ, chuyển khoản, theo dõi, chốt ngày, ZIP.
3. **1c:** thống kê, Excel, các mục P1 còn lại.

---

## 13. Tiêu chí thành công

| Chỉ số | Mục tiêu |
|---|---|
| Thời gian admin tổng hợp đơn và gửi quán | Dưới **5 phút** mỗi ngày |
| Thời gian admin xử lý voucher cuối ngày | Dưới **10 phút** mỗi ngày |
| Tỉ lệ đơn có đủ voucher trước 18:30 | Trên **90%** |
| Tỉ lệ ảnh voucher đọc đúng, không phải sửa | Trên **80%** (riêng mã voucher: 100%) |
| Số người dùng app thay cho Poll | **100%** thành viên sau 2 tuần |

---

## 14. Rủi ro và câu hỏi mở

### 14.1 Rủi ro
| ID | Rủi ro | Giảm thiểu |
|---|---|---|
| R1 | **Giới hạn số tester** chưa rõ, có thể dưới 30 | Kiểm tra sớm khi mời cả nhóm. Phương án dự phòng là làm bản Web App (NFR-08) |
| R2 | Zalo đổi chính sách cho bản Testing | Dữ liệu nằm ở backend riêng, có thể chuyển sang Web App |
| R3 | Đọc ảnh sai | Người dùng luôn xác nhận lại. Mã voucher lấy từ QR nên rất chắc chắn |
| R4 | Mẫu màn hình voucher thay đổi (app voucher cập nhật giao diện) | Phần đọc chữ tách riêng, dễ sửa. Mã QR ít khi đổi |
| R5 | Backend gặp sự cố đúng giờ cao điểm | Chọn nền tảng ổn định, theo dõi lỗi. Admin có thể quay lại dùng Poll tạm thời |
| R6 | Ảnh đã xoá sau 3 ngày mà quán khiếu nại muộn | Vẫn còn mã, mệnh giá và thời gian dạng chữ để đối chiếu |

### 14.2 Câu hỏi mở 🟡
| # | Câu hỏi | Đề xuất |
|---|---|---|
| Q1 | Người mới vào app có cần admin duyệt không? | Không cần |
| Q2 | Text gửi quán có cần **chi tiết theo tên người** không? | Có, để quán ghi tên lên hộp |
| Q3 | Voucher **sai ngày** thì chặn hay chỉ gắn cờ? | Gắn cờ |
| Q4 | Có cần lưu **số tài khoản hoặc QR chuyển khoản của quán** trong app để người dùng chuyển cho tiện không? | Có (P1) |
| Q5 | Ai trả **chi phí hosting** (nếu có), và giới hạn bao nhiêu mỗi tháng? | Hướng tới 0đ |
| Q6 | Ngoài bạn còn ai là **admin** ngay từ đầu? | Chỉ bạn, cấp thêm sau |
| Q7 | App có cần biết **ngày nghỉ**, hay admin không mở đợt là đủ? | Admin không mở đợt là đủ |
| Q8 | Một voucher có thể dùng ở **quán A nhưng gửi cho đơn quán B** của cùng người không? (Theo BR-08 thì **không**.) | Không |
