import { useEffect } from "react";
import { Button, Page, useNavigate, useSnackbar } from "zmp-ui";

import { UpdateBanner } from "@/components/app-version";
import { useConfirm } from "@/components/confirm";
import { PayChip } from "@/components/payments";
import { ZaloProfileCard } from "@/components/zalo-profile";
import { Card, Chevron, Empty, ErrorBox, Loading, SectionTitle, StatusBadge, Thumb, useLoad, useNow } from "@/components/ui";
import { del, fileUrl, get } from "@/lib/api";
import { dishList, hhmm, longDate, ordererNames, untilText, vnd, vnToday } from "@/lib/format";
import { APP_NAME } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Order, Orderer, Round, Today } from "@/lib/types";

/** Today's round: status, a timeline open → chốt → khoá with "now" on it, and what's left. */
function RoundInfo({ round, now }: { round: Round; now: number }) {
  const t = round.times;
  let line = "";
  if (round.status === "scheduled") line = `Mở nhận đơn sau ${untilText(round.openAt, now)}`;
  if (round.status === "open") line = `Còn ${untilText(round.softCloseAt, now)} để đặt`;
  if (round.status === "late") line = `Gia hạn: còn ${untilText(round.hardCloseAt, now)} (đơn bị đánh dấu muộn)`;
  if (round.status === "locked") line = `Đã khoá đơn lúc ${t.hardCloseTime}`;
  if (round.status === "finalized") line = "Admin đã chốt ngày";

  const start = Date.parse(round.openAt);
  const soft = Date.parse(round.softCloseAt);
  const end = Date.parse(round.hardCloseAt);
  const pct = (x: number) => Math.min(100, Math.max(0, ((x - start) / Math.max(1, end - start)) * 100));
  const nowPct = pct(now);
  const softPct = pct(soft);
  const live = round.status === "open" || round.status === "late";
  // labels would overlap when "chốt" sits near either end of the bar
  const crowded = softPct > 78 || softPct < 22;

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Cơm trưa hôm nay</p>
          <p className={`mt-0.5 text-lg font-extrabold leading-tight ${live ? "text-brand-600" : "text-ink"}`}>{line}</p>
        </div>
        <StatusBadge status={round.status} />
      </div>
      <div>
        <div className="relative h-2 rounded-full bg-[#F1ECE7]">
          <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-brand-200 to-brand-500" style={{ width: `${nowPct}%` }} />
          <div className="absolute -top-1 h-4 w-0.5 rounded bg-ink/30" style={{ left: `${softPct}%` }} />
          {live && (
            <div
              className="absolute -top-1.5 h-5 w-5 -translate-x-1/2 rounded-full border-[3px] border-white bg-brand-500 shadow-lift"
              style={{ left: `${nowPct}%` }}
            />
          )}
        </div>
        <div className="relative mt-2 h-8 text-[11px] text-ink-soft">
          <span className="absolute left-0">
            <b className="tabular block text-xs text-ink">{t.openTime}</b>Mở đơn
          </span>
          {crowded ? (
            <span className="absolute right-0 text-right">
              <b className="tabular block text-xs text-ink">
                {t.softCloseTime} · {t.hardCloseTime}
              </b>
              Chốt · Khoá
            </span>
          ) : (
            <>
              <span className="absolute -translate-x-1/2 text-center" style={{ left: `${softPct}%` }}>
                <b className="tabular block text-xs text-ink">{t.softCloseTime}</b>Chốt
              </span>
              <span className="absolute right-0 text-right">
                <b className="tabular block text-xs text-ink">{t.hardCloseTime}</b>Khoá
              </span>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function OrderCard({
  order,
  people,
  myId,
  editUntil,
  canEdit,
  showPay,
  onEdit,
  onCancel,
  onPay,
}: {
  order: Order;
  /** Everyone who ordered at this restaurant today (me included). */
  people: Orderer[];
  myId: number | undefined;
  /** "10:30" while the order can still be changed. */
  editUntil: string | null;
  canEdit: boolean;
  showPay: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onPay: () => void;
}) {
  const others = people.filter((p) => p.userId !== myId);
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DDF3E4] text-lg font-bold text-[#1F7A45]">✓</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#1F7A45]">
            Đã đặt thành công{order.isLate && <span className="ml-1.5 rounded-full bg-[#FFF0C2] px-2 py-0.5 text-[#8A5A00]">Muộn</span>}
          </p>
          <p className="truncate text-lg font-extrabold leading-tight">{order.restaurantName}</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            {editUntil ? `Sửa hoặc huỷ được đến ${editUntil}` : "Đã khoá đơn, không sửa được nữa"}
          </p>
        </div>
      </div>
      <div className="rounded-2xl bg-cream px-3 py-2.5 text-sm">
        {others.length === 0 ? (
          <p className="text-ink-soft">👥 Bạn là người đầu tiên đặt quán này hôm nay</p>
        ) : (
          <>
            <p className="font-semibold">
              👥 Đặt cùng {others.length} người khác · quán có {people.length} người
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {others.map((p) => (
                <span key={p.userId} className="flex max-w-full items-center gap-1 rounded-full bg-white py-0.5 pl-0.5 pr-2 text-xs shadow-card">
                  {p.avatarUrl ? (
                    <img src={p.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-50 text-[10px] font-bold text-brand-600">
                      {p.name.trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="truncate">{p.name}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Món của bạn</p>
      <ul className="space-y-1.5 text-sm">
        {order.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3">
            <span>
              <span className="mr-1.5 inline-block min-w-[1.5rem] rounded-md bg-[#F6F0EB] px-1 text-center text-xs font-bold text-ink-soft">
                {i.quantity}×
              </span>
              {i.name}
              {i.note && <span className="block pl-8 text-xs text-ink-soft">{i.note}</span>}
            </span>
            <span className="tabular text-ink-soft">{vnd(i.price * i.quantity)}</span>
          </li>
        ))}
      </ul>
      {order.note && <p className="rounded-xl bg-[#F6F0EB] px-3 py-2 text-xs text-ink-soft">📝 {order.note}</p>}
      <div className="flex items-center justify-between border-t border-dashed border-[#EADFD6] pt-3">
        <span className="text-sm text-ink-soft">Tổng</span>
        <span className="tabular text-lg font-extrabold">{vnd(order.totalAmount)}</span>
      </div>
      {showPay && order.payment && (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-cream p-2.5">
          {/* vouchers are pooled per restaurant: show the restaurant's total, not only this order */}
          <span className="min-w-0 text-sm">
            <span className="mr-1.5 text-xs text-ink-soft">Cả quán</span>
            <PayChip status={order.payment.pool.status} diff={order.payment.pool.status === "none" ? -order.payment.pool.total : order.payment.pool.diff} />
          </span>
          <Button size="small" variant={order.payment.closedAt ? "secondary" : "primary"} onClick={onPay}>
            {order.payment.closedAt ? "Đã chốt · xem" : order.payment.pool.paid > 0 ? "Xem / gửi thêm" : "Gửi voucher"}
          </Button>
        </div>
      )}
      {canEdit && (
        <div className="flex gap-2">
          <Button size="small" variant="secondary" fullWidth onClick={onEdit}>
            Sửa đơn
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
  const orderers = new Map(data?.orderers?.restaurants.map((r) => [r.restaurantId, r]) ?? []);
  const peopleCount = data?.orderers?.peopleCount ?? 0;
  const afterLock = round?.status === "locked" || round?.status === "finalized";
  // pooled per restaurant: remind while the restaurant's total is not covered yet
  const needVoucher = data?.myOrders.filter((o) => o.payment && (o.payment.pool.status === "none" || o.payment.pool.status === "short") && !o.payment.closedAt) ?? [];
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
    <Page className="bg-cream pb-28">
      {confirmDialog}
      <header className="safe-top relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-600 via-brand-500 to-[#F8934A] px-5 pb-20 text-white">
        <span className="pointer-events-none absolute -right-10 -top-6 h-44 w-44 rounded-full bg-white/10" />
        <span className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-white/10" />
        {/* top row leaves room on the right for Zalo's ••• / ✕ capsule */}
        <div className="flex h-11 items-center pr-24 text-sm font-bold opacity-95">🍱 {APP_NAME}</div>
        <p className="mt-3 text-sm text-white/85">Xin chào,</p>
        <p className="truncate text-[26px] font-extrabold leading-tight">{me?.name} 👋</p>
        <p className="mt-1 text-sm text-white/85">{longDate(data?.date ?? vnToday())} · Hôm nay ăn gì?</p>
      </header>
      <div className="relative -mt-14 space-y-4 px-4">
        <UpdateBanner />
        {!me?.displayName && <ZaloProfileCard dismissible />}

        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}

        {data && !round && (
          <Card>
            <Empty>
              Hôm nay chưa có đợt đặt cơm.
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
              <div className={`rounded-2.5xl p-4 text-sm font-medium ${pastDeadline ? "bg-[#FDE2DE] text-[#B4271B]" : "bg-[#FFF0C2] text-[#6B4600]"}`}>
                ⏰ {pastDeadline ? "Đã quá hạn gửi voucher" : `Nhớ gửi voucher trước ${round.times.voucherDeadlineTime}`}:{" "}
                {needVoucher.map((o) => o.restaurantName).join(", ")}
              </div>
            )}

            {data!.myOrders.length > 0 && (
              <section className="space-y-2">
                <SectionTitle>Đơn của tôi</SectionTitle>
                {data!.myOrders.map((o) => (
                  <OrderCard
                    key={o.id}
                    order={o}
                    people={orderers.get(o.restaurantId)?.people ?? []}
                    myId={me?.id}
                    editUntil={canOrder ? (round.status === "late" ? round.times.hardCloseTime : round.times.softCloseTime) : null}
                    canEdit={canOrder}
                    showPay={afterLock}
                    onEdit={() => navigate(`/order/${o.restaurantId}`)}
                    onCancel={() => cancel(o)}
                    onPay={() => navigate(`/pay/${o.roundId}/${o.restaurantId}`)}
                  />
                ))}
              </section>
            )}

            {round.status === "locked" && (
              <Button variant="secondary" fullWidth onClick={() => navigate(`/pay-help/${round.id}`)}>
                Nộp voucher hộ quán còn thiếu
              </Button>
            )}

            <section className="space-y-2">
              <SectionTitle right={peopleCount ? `👥 ${peopleCount} người đã đặt` : undefined}>Quán hôm nay</SectionTitle>
              {data!.restaurants.map((r) => {
                const ordered = orderedIds.has(r.id);
                const disabled = !canOrder;
                const people = orderers.get(r.id)?.people ?? [];
                const dishes = orderers.get(r.id)?.dishes ?? [];
                const photo = r.menu.find((m) => m.imageUrl)?.imageUrl;
                const cheapest = Math.min(...r.menu.map((m) => m.price), Infinity);
                return (
                  <button
                    key={r.id}
                    disabled={disabled}
                    onClick={() => navigate(`/order/${r.id}`)}
                    className="flex w-full items-center gap-3 rounded-2.5xl bg-white p-3 text-left shadow-card transition active:scale-[0.98] disabled:opacity-60"
                  >
                    <Thumb src={photo ? fileUrl(photo) : null} name={r.name} size={64} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{r.name}</span>
                      <span className="mt-0.5 block text-xs text-ink-soft">
                        {r.menu.length} món{Number.isFinite(cheapest) && <> · từ <b className="text-brand-600">{vnd(cheapest)}</b></>}
                      </span>
                      {people.length > 0 && (
                        <span className="mt-1 block truncate text-xs text-ink-soft">
                          👥 <b className="text-ink">{people.length}</b> người: {ordererNames(people)}
                        </span>
                      )}
                      {dishes.length > 0 && <span className="mt-0.5 block truncate text-xs text-ink-soft">🍽 {dishList(dishes, 3)}</span>}
                      {ordered && <span className="mt-1.5 inline-block rounded-full bg-[#DDF3E4] px-2 py-0.5 text-[11px] font-semibold text-[#1F7A45]">✓ Đã đặt</span>}
                    </span>
                    <span className={`flex h-9 w-9 items-center justify-center rounded-full ${disabled ? "bg-[#F1ECE7] text-ink-faint" : "bg-brand-50 text-brand-600"}`}>
                      <Chevron />
                    </span>
                  </button>
                );
              })}
            </section>

            <p className="pb-2 text-center text-xs text-ink-faint">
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
