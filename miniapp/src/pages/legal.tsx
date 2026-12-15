import type { ReactNode } from "react";
import { Header, Page, useNavigate } from "zmp-ui";

import { Card } from "@/components/ui";
import { APP_NAME, CONTACT, OPERATOR, POLICY_UPDATED } from "@/lib/legal";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h2 className="font-semibold">{title}</h2>
      <div className="space-y-1 text-sm leading-relaxed text-ink">{children}</div>
    </section>
  );
}

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page className="has-header bg-cream pb-16">
      <Header title={title} />
      <div className="p-4">
        <Card className="space-y-4">
          {children}
          <p className="text-xs text-ink-soft">Cập nhật lần cuối: {POLICY_UPDATED}</p>
        </Card>
      </div>
    </Page>
  );
}

/** Shown inside the Mini App (no external links – Zalo review rule 4.1). */
export function PrivacyPage() {
  return (
    <LegalPage title="Chính sách bảo mật">
      <h1 className="text-lg font-bold">
        Chính sách bảo mật của Mini App “{APP_NAME}”
      </h1>
      <Section title="1. Đơn vị vận hành">
        <p>
          Mini App “{APP_NAME}” do <b>{OPERATOR}</b> vận hành. Đây là công cụ cho một nhóm người dùng khép kín (thành viên được admin nhóm cấp mã)
          đặt cơm trưa chung và gửi voucher / xác nhận chuyển khoản cho quán ăn. Người dùng không phải là nhân viên của {OPERATOR}.
        </p>
      </Section>
      <Section title="2. Thông tin chúng tôi thu thập">
        <ul className="list-disc space-y-1 pl-5">
          <li>Mã định danh Zalo của bạn trong Mini App (để nhận ra bạn khi đăng nhập).</li>
          <li>Tên và ảnh đại diện Zalo – chỉ khi bạn bấm “Cho phép”. Bạn có thể từ chối và dùng tên tự đặt.</li>
          <li>Tên hiển thị bạn tự nhập, các món bạn đặt, số tiền, trạng thái gửi voucher.</li>
          <li>Ảnh voucher / ảnh chuyển khoản bạn tải lên, và thông tin đọc được từ ảnh (mệnh giá, số lượng, thời gian, mã QR).</li>
          <li>Mã cuộc trò chuyện với Zalo Bot nhắc giờ – chỉ khi bạn tự kết nối bằng mã trong mục “Tôi”.</li>
        </ul>
        <p>Ứng dụng không thu thập số điện thoại, vị trí, danh bạ, và không thu tiền của bạn.</p>
      </Section>
      <Section title="3. Mục đích sử dụng">
        <ul className="list-disc space-y-1 pl-5">
          <li>Tổng hợp đơn để gửi quán (món, số lượng; tên người đặt chỉ khi admin chọn gửi kèm tên).</li>
          <li>Cho thành viên trong nhóm xem ai đã đặt món gì để tham khảo, và gom voucher theo quán.</li>
          <li>Đối chiếu voucher / chuyển khoản với đơn để admin của nhóm kiểm tra.</li>
          <li>Nhắc những người chưa gửi voucher trong nhóm.</li>
          <li>
            Nếu bạn kết nối Zalo Bot: gửi tin nhắn tự động nhắc giờ đặt cơm và gửi voucher. Bạn có thể tắt (nhắn “TẮT” cho bot hoặc tắt trong mục
            “Tôi”) hoặc huỷ kết nối bất cứ lúc nào.
          </li>
        </ul>
      </Section>
      <Section title="4. Ai được xem thông tin của bạn">
        <ul className="list-disc space-y-1 pl-5">
          <li>Admin của nhóm: xem đơn, ảnh voucher, danh sách thành viên.</li>
          <li>Quán ăn: nhận danh sách món (mặc định không kèm tên người đặt), và ảnh voucher khi admin gửi.</li>
          <li>
            Thành viên khác trong nhóm: thấy tên, ảnh đại diện và các món bạn đặt trong ngày (không có giá, ghi chú); ở trang gửi voucher của một
            quán: tiền đơn của bạn và số bạn đã gửi cho quán đó; tên bạn trong danh sách nhắc gửi voucher.
          </li>
        </ul>
      </Section>
      <Section title="5. Bên thứ ba xử lý dữ liệu">
        <ul className="list-disc space-y-1 pl-5">
          <li>Zalo: đăng nhập, nền tảng chạy Mini App, và Zalo Bot gửi tin nhắc (nếu bạn kết nối).</li>
          <li>Cloudflare: máy chủ lưu trữ dữ liệu của ứng dụng.</li>
          <li>
            OpenAI: <b>chỉ khi</b> admin bật “Đọc ảnh bằng AI” cho bạn, ảnh voucher / chuyển khoản (và ảnh thực đơn do admin tải lên) được gửi tới
            OpenAI để đọc thông tin, kèm yêu cầu không lưu lại nội dung. Nếu chưa được bật, ảnh chỉ được đọc ngay trên điện thoại của bạn.
          </li>
        </ul>
        <p>Chúng tôi không bán hay chia sẻ dữ liệu của bạn cho bên nào khác.</p>
      </Section>
      <Section title="6. Thời gian lưu trữ">
        <ul className="list-disc space-y-1 pl-5">
          <li>Ảnh voucher / chuyển khoản tự động bị xoá sau 3 ngày.</li>
          <li>Đơn đặt và tên thành viên được giữ để tra cứu lịch sử, cho đến khi bạn yêu cầu xoá.</li>
        </ul>
      </Section>
      <Section title="7. Quyền của bạn">
        <p>
          Bạn có thể xem, sửa tên hiển thị trong mục “Tôi”, thu hồi quyền tên / ảnh Zalo trong phần cài đặt quyền của Zalo, và yêu cầu xoá tài
          khoản cùng dữ liệu bằng cách liên hệ admin nhóm của bạn hoặc {OPERATOR} qua {CONTACT}.
        </p>
      </Section>
      <Section title="8. Liên hệ">
        <p>
          Admin nhóm của bạn (trong mục Thành viên), hoặc {OPERATOR} qua {CONTACT}.
        </p>
      </Section>
    </LegalPage>
  );
}

export function TermsPage() {
  return (
    <LegalPage title="Điều khoản sử dụng">
      <h1 className="text-lg font-bold">
        Điều khoản sử dụng Mini App “{APP_NAME}”
      </h1>
      <Section title="1. Phạm vi">
        <p>
          “{APP_NAME}” do <b>{OPERATOR}</b> vận hành, dành riêng cho thành viên nhóm đặt cơm được admin nhóm cấp mã. Người ngoài nhóm không sử
          dụng được các chức năng đặt cơm. Việc dùng ứng dụng không tạo ra quan hệ lao động hay hợp đồng nào giữa bạn và {OPERATOR}.
        </p>
      </Section>
      <Section title="2. Ứng dụng không xử lý thanh toán">
        <p>
          Ứng dụng chỉ ghi nhận món đặt và giúp đối chiếu voucher / chuyển khoản. Ứng dụng không thu, giữ hay chuyển tiền. Việc thanh toán
          (voucher của công ty hoặc chuyển khoản) diễn ra trực tiếp giữa bạn và quán ăn.
        </p>
      </Section>
      <Section title="3. Trách nhiệm của bạn">
        <ul className="list-disc space-y-1 pl-5">
          <li>Đặt món đúng giờ nhận đơn của nhóm và tự chịu trách nhiệm về món đã đặt.</li>
          <li>Chỉ tải lên ảnh voucher / chuyển khoản thật, của chính bạn, cho đúng đơn.</li>
          <li>Không dùng ứng dụng cho mục đích khác ngoài đặt cơm của nhóm.</li>
        </ul>
      </Section>
      <Section title="4. Quyền của admin nhóm">
        <p>Admin có thể tạo / đóng đợt đặt cơm, sửa thực đơn, xem đơn và ảnh voucher, khoá tài khoản dùng sai mục đích.</p>
      </Section>
      <Section title="5. Dữ liệu cá nhân">
        <p>Việc thu thập và sử dụng dữ liệu tuân theo Chính sách bảo mật của Mini App “{APP_NAME}”.</p>
      </Section>
      <Section title="6. Thay đổi điều khoản">
        <p>Điều khoản có thể được cập nhật; ngày cập nhật được ghi ở cuối trang này.</p>
      </Section>
      <Section title="7. Liên hệ">
        <p>
          Admin nhóm của bạn (trong mục Thành viên), hoặc {OPERATOR} qua {CONTACT}.
        </p>
      </Section>
    </LegalPage>
  );
}

/** "Chính sách bảo mật · Điều khoản sử dụng" links (in-app pages). */
export function LegalLinks({ className = "" }: { className?: string }) {
  const navigate = useNavigate();
  return (
    <p className={`text-center text-xs text-ink-soft ${className}`}>
      <button className="underline" onClick={() => navigate("/privacy")}>
        Chính sách bảo mật
      </button>
      {" · "}
      <button className="underline" onClick={() => navigate("/terms")}>
        Điều khoản sử dụng
      </button>
    </p>
  );
}
