import { useEffect } from "react";
import { Button, Header, Icon, Page, useNavigate, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { PayChip } from "@/components/payments";
import { ZaloProfileCard } from "@/components/zalo-profile";
import { Card, Empty, ErrorBox, Loading, StatusBadge, useLoad, useNow } from "@/components/ui";
import { del, get } from "@/lib/api";
import { hhmm, longDate, untilText, vnd } from "@/lib/format";
import { APP_NAME } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Order, Round, Today } from "@/lib/types";

const MAX_RESTAURANTS = 2;

function RoundInfo({ round, now }: { round: Round; now: number }) {
  const t = round.times;
  let line = "";
  if (round.status === "scheduled") line = `Mở nhận đơn sau ${untilText(round.openAt, now)}`;
  if (round.status === "open") line = `Còn ${untilText(round.softCloseAt, now)} để đặt`;
  if (round.status === "late") line = `Đang gia hạn, còn ${untilText(round.hardCloseAt, now)} (đơn sẽ bị đánh dấu muộn)`;
  if (round.status === "locked") line = `Đã khoá đơn lúc ${t.hardCloseTime}`;
  if (round.status === "finalized") line = "Admin đã chốt ngày";
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{longDate(round.date)}</span>
        <StatusBadge status={round.status} />
      </div>
      <p className="text-sm text-gray-600">
        Nhận đơn {t.openTime} – {t.softCloseTime} (gia hạn tới {t.hardCloseTime})
      </p>
      <p className="text-sm font-medium text-[#F0582A]">{line}</p>
    </Card>
  );
}

function OrderCard({
  order,
  canEdit,
  showPay,
  onEdit,
  onCancel,
  onPay,
}: {
  order: Order;
  canEdit: boolean;
  showPay: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onPay: () => void;
}) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{order.restaurantName}</span>
        {order.isLate && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Muộn</span>}
      </div>
      <ul className="space-y-1 text-sm">
        {order.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3">
            <span>
              {i.name} <span className="text-gray-500">x{i.quantity}</span>
              {i.note && <span className="block text-xs text-gray-500">{i.note}</span>}
            </span>
            <span className="tabular-nums text-gray-600">{vnd(i.price * i.quantity)}</span>
          </li>
        ))}
      </ul>
      {order.note && <p className="text-xs text-gray-500">Ghi chú: {order.note}</p>}
      <div className="flex items-center justify-between border-t pt-2">
        <span className="text-sm text-gray-600">Tổng</span>
        <span className="font-semibold tabular-nums">{vnd(order.totalAmount)}</span>
      </div>
      {showPay && order.payment && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 p-2">
          <span className="text-sm">
            <PayChip status={order.payment.status} diff={order.payment.diff} />
            <span className="ml-2 text-xs text-gray-500">{order.payment.payments.length} ảnh</span>
          </span>
          <Button size="small" variant={order.payment.closedAt ? "secondary" : "primary"} onClick={onPay}>
            {order.payment.closedAt ? "Đã chốt · xem" : order.payment.payments.length ? "Xem / gửi thêm" : "Gửi voucher"}
          </Button>
        </div>
      )}
      {canEdit && (
        <div className="flex gap-2 pt-1">
          <Button size="small" variant="secondary" fullWidth onClick={onEdit}>
            Sửa
          </Button>
          <Button size="small" variant="tertiary" type="danger" fullWidth onClick={onCancel}>
            Huỷ đơn
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function HomePage() {
  const { me } = useSession();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const now = useNow(15000);
  const { data, error, loading, reload } = useLoad(() => get<Today>("/api/today"));

  // refresh when the round changes state (e.g. opens/closes while the screen is open)
  useEffect(() => {
    const t = setInterval(reload, 60000);
    return () => clearInterval(t);
  }, [reload]);

  const round = data?.round ?? null;
  const canOrder = round?.status === "open" || round?.status === "late";
  const orderedIds = new Set(data?.myOrders.map((o) => o.restaurantId));
  const full = orderedIds.size >= MAX_RESTAURANTS;
  const afterLock = round?.status === "locked" || round?.status === "finalized";
  const needVoucher = data?.myOrders.filter((o) => o.payment && (o.payment.status === "none" || o.payment.status === "short")) ?? [];
  const showRemind = round?.status === "locked" && needVoucher.length > 0 && now >= Date.parse(round.remindFromAt);
  const pastDeadline = round ? now > Date.parse(round.voucherDeadlineAt) : false;

  const cancel = async (o: Order) => {
    if (!(await confirm(`Huỷ đơn ở ${o.restaurantName}?`))) return;
    try {
      await del(`/api/orders/${o.id}`);
      openSnackbar({ text: "Đã huỷ đơn", type: "success" });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Page className="has-header bg-gray-50 pb-24">
      <Header title={APP_NAME} showBackIcon={false} />
      {confirmDialog}
      <div className="space-y-4 p-4">
        <p className="text-sm text-gray-600">
          Xin chào <b>{me?.name}</b> 👋
        </p>
        {!me?.displayName && <ZaloProfileCard dismissible />}

        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}

        {data && !round && (
          <Card>
            <Empty>
              🍚 Hôm nay chưa có đợt đặt cơm.
              {me?.role === "admin" && (
                <div className="mt-4">
                  <Button size="small" onClick={() => navigate(`/admin/round/${data.date}`)}>
                    Tạo đợt hôm nay
                  </Button>
                </div>
              )}
            </Empty>
          </Card>
        )}

        {round && (
          <>
            <RoundInfo round={round} now={now} />

            {showRemind && (
              <div className={`rounded-2xl p-4 text-sm ${pastDeadline ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                ⏰ {pastDeadline ? "Đã quá hạn gửi voucher" : `Nhớ gửi voucher trước ${round.times.voucherDeadlineTime}`}:{" "}
                {needVoucher.map((o) => o.restaurantName).join(", ")}
              </div>
            )}

            {data!.myOrders.length > 0 && (
              <section className="space-y-2">
                <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-gray-500">Đơn của tôi</h2>
                {data!.myOrders.map((o) => (
                  <OrderCard
                    key={o.id}
                    order={o}
                    canEdit={canOrder}
                    showPay={afterLock}
                    onEdit={() => navigate(`/order/${o.restaurantId}`)}
                    onCancel={() => cancel(o)}
                    onPay={() => navigate(`/pay/${o.id}`)}
                  />
                ))}
              </section>
            )}

            {round.status === "locked" && (
              <Button variant="secondary" fullWidth onClick={() => navigate(`/pay-help/${round.id}`)}>
                Gửi voucher hộ người khác
              </Button>
            )}

            <section className="space-y-2">
              <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-gray-500">
                Quán hôm nay {canOrder && `· tối đa ${MAX_RESTAURANTS} quán`}
              </h2>
              {data!.restaurants.map((r) => {
                const ordered = orderedIds.has(r.id);
                const disabled = !canOrder || (full && !ordered);
                return (
                  <button
                    key={r.id}
                    disabled={disabled}
                    onClick={() => navigate(`/order/${r.id}`)}
                    className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-black/5 disabled:opacity-60"
                  >
                    <span>
                      <span className="block font-semibold">{r.name}</span>
                      <span className="text-xs text-gray-500">
                        {r.menu.length} món · từ {vnd(Math.min(...r.menu.map((m) => m.price), Infinity) || 0)}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 text-sm">
                      {ordered && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">Đã đặt</span>}
                      {!ordered && full && canOrder && <span className="text-xs text-gray-500">Đủ {MAX_RESTAURANTS} quán</span>}
                      <Icon icon="zi-chevron-right" />
                    </span>
                  </button>
                );
              })}
            </section>

            <p className="text-center text-xs text-gray-400">
              Cập nhật lúc {hhmm(data!.serverTime)} ·{" "}
              <button className="underline" onClick={reload}>
                Làm mới
              </button>
            </p>
          </>
        )}
      </div>
    </Page>
  );
}
