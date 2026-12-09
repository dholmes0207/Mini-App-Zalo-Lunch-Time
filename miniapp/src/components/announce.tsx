import { Button, useNavigate, useSnackbar } from "zmp-ui";

import { useShareText } from "@/components/share";
import { Card, useLoad } from "@/components/ui";
import { get } from "@/lib/api";
import { copyText, longDate, untilText } from "@/lib/format";
import { APP_NAME } from "@/lib/legal";
import type { Round, RoundStatus, Summary } from "@/lib/types";

type Announcement = { key: string; label: string; when: string; for: RoundStatus[]; text: () => string };

/**
 * Ready-made messages for the team's Zalo group at each step of the day (open, closing soon, late window,
 * locked + voucher deadline). Admin taps "Chia sẻ" → Zalo share sheet → pick the group. Texts are built at tap
 * time so "còn X phút" is current. The step matching the round's status is highlighted.
 */
export function AnnounceCard({ round }: { round: Round }) {
  const navigate = useNavigate();
  const share = useShareText();
  const { openSnackbar } = useSnackbar();
  const { data: summary } = useLoad(() => get<Summary>(`/api/admin/rounds/${round.id}/summary`), [round.id]);

  const t = round.times;
  const day = longDate(round.date);
  const names = summary?.restaurants.map((r) => r.restaurantName).join(", ") ?? "";
  const orders = summary?.totalOrders ?? 0;
  const portions = summary?.restaurants.reduce((s, r) => s + r.totalPortions, 0) ?? 0;

  const items: Announcement[] = [
    {
      key: "open",
      label: "Mở đặt cơm",
      when: t.openTime,
      for: ["scheduled", "open"],
      text: () =>
        [
          `🍱 Đặt cơm trưa – ${day}`,
          names && `Quán hôm nay: ${names}`,
          `Nhận đơn ${t.openTime}–${t.softCloseTime} (muộn nhất ${t.hardCloseTime}).`,
          `Vào app ${APP_NAME} để đặt nhé!`,
        ]
          .filter(Boolean)
          .join("\n"),
    },
    {
      key: "closing",
      label: "Sắp chốt đơn",
      when: t.softCloseTime,
      for: ["open"],
      text: () =>
        Date.now() < Date.parse(round.softCloseAt)
          ? `⏰ Còn ${untilText(round.softCloseAt, Date.now())} nữa chốt đơn cơm trưa (${t.softCloseTime}).\nĐã có ${orders} người đặt – ai chưa đặt vào app đặt ngay nhé!`
          : `⏰ Đã đến giờ chốt đơn cơm trưa (${t.softCloseTime}). Ai chưa đặt còn kịp đặt muộn đến ${t.hardCloseTime}.`,
    },
    {
      key: "late",
      label: "Chốt muộn",
      when: t.hardCloseTime,
      for: ["late"],
      text: () =>
        Date.now() < Date.parse(round.hardCloseAt)
          ? `⚠️ Đã chốt đơn lúc ${t.softCloseTime}. Ai quên đặt còn ${untilText(round.hardCloseAt, Date.now())} (đến ${t.hardCloseTime}) để đặt muộn, sau đó khoá đơn.`
          : `⚠️ Đã hết giờ đặt muộn (${t.hardCloseTime}), đơn cơm trưa hôm nay đã khoá.`,
    },
    {
      key: "locked",
      label: "Đóng đơn + hạn gửi voucher",
      when: t.voucherDeadlineTime,
      for: ["locked"],
      text: () =>
        [
          `🔒 Đã khoá đơn cơm trưa – ${day}: ${orders} người, ${portions} suất.`,
          `Nhận cơm xong nhớ gửi voucher / chuyển khoản trong app trước ${t.voucherDeadlineTime} nhé!`,
        ].join("\n"),
    },
  ];

  return (
    <Card className="space-y-2">
      <div>
        <p className="font-semibold">Thông báo cho nhóm</p>
        <p className="text-xs text-gray-500">Bấm Chia sẻ rồi chọn nhóm Zalo của team. Mục đang đến giờ được tô màu.</p>
      </div>
      {items.map((a) => {
        const now = a.for.includes(round.status);
        return (
          <div key={a.key} className={`flex items-center gap-2 rounded-xl p-2 ${now ? "bg-orange-50 ring-1 ring-orange-200" : ""}`}>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{a.label}</p>
              <p className="text-xs text-gray-500">{a.when}</p>
            </div>
            <Button size="small" variant={now ? "primary" : "secondary"} disabled={!summary} onClick={() => share(a.text())}>
              Chia sẻ
            </Button>
            <Button
              size="small"
              variant="tertiary"
              disabled={!summary}
              onClick={async () => openSnackbar({ text: (await copyText(a.text())) ? "Đã copy" : "Không copy được", type: "success" })}
            >
              Copy
            </Button>
          </div>
        );
      })}
      <div className={`flex items-center gap-2 rounded-xl p-2 ${round.status === "locked" && Date.now() >= Date.parse(round.remindFromAt) ? "bg-orange-50 ring-1 ring-orange-200" : ""}`}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Nhắc ai chưa gửi voucher</p>
          <p className="text-xs text-gray-500">từ {t.remindFromTime} · danh sách tên ở trang Voucher</p>
        </div>
        <Button size="small" variant="secondary" onClick={() => navigate(`/admin/vouchers/${round.id}`)}>
          Mở
        </Button>
      </div>
    </Card>
  );
}
