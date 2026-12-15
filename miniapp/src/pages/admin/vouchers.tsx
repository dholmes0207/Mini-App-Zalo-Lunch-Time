import { useState } from "react";
import { openShareSheet } from "zmp-sdk";
import { Button, Header, Modal, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { PayChip, PaymentList } from "@/components/payments";
import { useShareText } from "@/components/share";
import { Card, ErrorBox, Field, inputCls, Loading, StatusBadge, Stepper, Toggle, useLoad } from "@/components/ui";
import { del, fileUrl, get, patch, post } from "@/lib/api";
import { copyText, FLAG_LABEL, longDate, vnd } from "@/lib/format";
import type { Payment, VoucherOverview } from "@/lib/types";
import { isFullAdmin, useSession } from "@/lib/session";

type Filter = "all" | "todo" | "flagged";

function EditPayment({ p, onClose, onSaved }: { p: Payment; onClose: () => void; onSaved: () => void }) {
  const { openSnackbar } = useSnackbar();
  const [code, setCode] = useState(p.voucherCode ?? "");
  const [denom, setDenom] = useState(p.denomination ?? 50000);
  const [uses, setUses] = useState(p.usesCount ?? 1);
  const [amount, setAmount] = useState(String(p.amount));
  const save = async (clearFlags: boolean) => {
    try {
      await patch(
        `/api/admin/payments/${p.id}`,
        p.type === "voucher" ? { voucherCode: code, denomination: denom, usesCount: uses, clearFlags } : { amount: Number(amount.replace(/\D/g, "")), clearFlags },
      );
      onSaved();
      onClose();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };
  return (
    <Modal visible title="Sửa / duyệt ảnh" onClose={onClose}>
      <div className="space-y-3 text-left">
        {p.imageUrl && <img src={fileUrl(p.imageUrl)} alt="" className="max-h-[40vh] w-full rounded-lg object-contain" />}
        {p.flags.map((f) => (
          <p key={f} className="text-xs text-amber-700">
            ⚠️ {FLAG_LABEL[f]}
          </p>
        ))}
        {p.ocrRestaurantName && <p className="text-xs text-ink-soft">Quán đọc được: {p.ocrRestaurantName}</p>}
        {p.type === "voucher" ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              {[50000, 10000].map((d) => (
                <button key={d} onClick={() => setDenom(d)} className={`rounded-xl border py-2 ${denom === d ? "border-brand-500 text-brand-500" : ""}`}>
                  {vnd(d)}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between text-sm">
              Số lượt <Stepper value={uses} onChange={(v) => setUses(Math.max(1, v))} max={20} />
            </div>
            <Field label="Mã voucher">
              <input className={`${inputCls} font-mono`} value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
          </>
        ) : (
          <Field label="Số tiền chuyển khoản">
            <input className={inputCls} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
        <div className="flex gap-2">
          <Button size="small" variant="secondary" fullWidth onClick={() => save(false)}>
            Lưu
          </Button>
          <Button size="small" fullWidth onClick={() => save(true)}>
            Lưu & duyệt
          </Button>
        </div>
        <Button size="small" variant="tertiary" fullWidth onClick={onClose}>
          Đóng
        </Button>
      </div>
    </Modal>
  );
}

export default function VouchersPage() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const share = useShareText();
  const [confirm, confirmDialog] = useConfirm();
  const { data, error, loading, reload } = useLoad(() => get<VoucherOverview>(`/api/admin/rounds/${roundId}/vouchers`), [roundId]);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<Payment | null>(null);

  const toast = (ok: boolean, text: string) => openSnackbar({ text: ok ? text : "Không copy được", type: ok ? "success" : "error" });

  const finalize = async (v: boolean) => {
    if (v && !(await confirm("Chốt ngày?", "Sau khi chốt, mọi người không gửi / xoá ảnh được nữa. Có thể mở lại."))) return;
    try {
      await post(`/api/admin/rounds/${roundId}/finalize`, { finalized: v });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  // No openOutApp / external browser (Zalo review rule 4.1): images go to the restaurant via Zalo's share sheet;
  // the ZIP link is only copied (admin opens it wherever they like).
  const copyZipLink = async (restaurantId: number) => {
    try {
      const { path } = await get<{ path: string }>(`/api/admin/rounds/${roundId}/restaurants/${restaurantId}/zip-link`);
      toast(await copyText(fileUrl(path)), "Đã copy link ZIP (hiệu lực 2 giờ)");
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const shareImages = async (r: VoucherOverview["restaurants"][number]) => {
    const imageUrls: string[] = [];
    for (const o of r.orders) for (const p of o.payments) if (p.imageUrl) imageUrls.push(fileUrl(p.imageUrl));
    if (!imageUrls.length) return;
    try {
      await openShareSheet({ type: "image", data: { imageUrls } });
    } catch {
      openSnackbar({ text: "Không mở được chia sẻ ảnh – dùng Link ZIP thay thế", type: "error", duration: 4000 });
    }
  };

  const remove = async (p: Payment) => {
    if (!(await confirm("Xoá ảnh này?"))) return;
    try {
      await del(`/api/payments/${p.id}`);
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const closeRestaurant = async (restaurantId: number, name: string, v: boolean) => {
    if (v && !(await confirm(`Chốt voucher ${name}?`, "Mọi người không gửi / xoá ảnh của quán này được nữa. Các quán khác vẫn mở. Có thể mở lại."))) return;
    try {
      await post(`/api/admin/rounds/${roundId}/restaurants/${restaurantId}/close`, { closed: v });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const finalized = data?.status === "finalized";
  // admins limited to some restaurants see only those; closing the whole day is for full admins
  const fullAdmin = isFullAdmin(useSession().me);

  return (
    <Page className="has-header bg-cream pb-10">
      <Header title="Theo dõi voucher" />
      {confirmDialog}
      {editing && <EditPayment p={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{longDate(data.date)}</span>
                <StatusBadge status={data.status} />
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                {[
                  ["Đơn", data.counts.orders, ""],
                  ["Chưa gửi", data.counts.none, "text-ink"],
                  ["Thiếu", data.counts.short, "text-red-600"],
                  ["Đủ", data.counts.done, "text-green-700"],
                ].map(([l, n, c]) => (
                  <div key={l as string} className="rounded-lg bg-cream p-2">
                    <p className={`text-lg font-bold ${c}`}>{n}</p>
                    <p className="text-ink-soft">{l}</p>
                  </div>
                ))}
              </div>
              {data.counts.flagged > 0 && <p className="text-xs text-amber-700">⚠️ {data.counts.flagged} đơn có ảnh cần admin xem lại</p>}
              {data.remindText ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button size="small" onClick={() => share(data.remindText)}>
                    Chia sẻ nhắc nhở
                  </Button>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={async () => toast(await copyText(data.remindText), "Đã copy – dán vào nhóm Zalo để nhắc")}
                  >
                    Copy danh sách
                  </Button>
                </div>
              ) : (
                <p className="text-center text-sm text-ink-soft">Mọi người đã gửi đủ 🎉</p>
              )}
              {fullAdmin && (
                <div className="flex items-center justify-between border-t pt-3">
                  <span className="text-sm">{finalized ? "Đã chốt – ảnh bị khoá" : "Chốt ngày (khoá gửi / xoá ảnh)"}</span>
                  <Toggle checked={finalized} onChange={finalize} />
                </div>
              )}
              <button className="text-xs text-ink-soft underline" onClick={() => navigate(`/admin/summary/${roundId}`)}>
                Xem tổng hợp đơn
              </button>
            </Card>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1 text-sm">
              {(
                [
                  ["all", "Tất cả"],
                  ["todo", "Chưa đủ"],
                  ["flagged", "Cần xem"],
                ] as [Filter, string][]
              ).map(([k, l]) => (
                <button key={k} onClick={() => setFilter(k)} className={`rounded-lg py-1.5 ${filter === k ? "bg-white font-medium shadow" : "text-ink-soft"}`}>
                  {l}
                </button>
              ))}
            </div>

            {data.restaurants.map((r) => {
              const poolDone = r.poolStatus === "exact" || r.poolStatus === "over";
              const orders = r.orders.filter((o) =>
                filter === "todo" ? !poolDone && o.sent < o.total : filter === "flagged" ? o.flags.length > 0 : true,
              );
              return (
                <Card key={r.restaurantId} className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-lg font-semibold">{r.restaurantName}</p>
                      <p className="text-xs text-ink-soft">
                        {r.orderCount} đơn · {vnd(r.orderTotal)} · đã gửi {vnd(r.paidTotal)}
                      </p>
                    </div>
                    <PayChip status={r.poolStatus} diff={r.poolStatus === "none" ? -r.orderTotal : r.diff} />
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-orange-50 px-3 py-2">
                    <span className="text-sm">
                      {r.closedAt
                        ? "✅ Đã chốt voucher quán này"
                        : poolDone
                          ? "Quán đủ rồi – chốt để gửi quán"
                          : `Chốt sớm quán này (quán còn thiếu ${vnd(-r.diff)})`}
                    </span>
                    <Toggle checked={!!r.closedAt} disabled={finalized} onChange={(v: boolean) => closeRestaurant(r.restaurantId, r.restaurantName, v)} />
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg bg-cream p-2 text-xs">{r.text}</pre>
                  <div className="grid grid-cols-2 gap-2">
                    <Button size="small" onClick={() => share(r.text)}>
                      Chia sẻ
                    </Button>
                    <Button size="small" variant="secondary" onClick={async () => toast(await copyText(r.text), "Đã copy tóm tắt voucher")}>
                      Copy
                    </Button>
                    <Button size="small" disabled={!r.imageCount} onClick={() => shareImages(r)}>
                      Chia sẻ {r.imageCount} ảnh
                    </Button>
                    <Button size="small" variant="secondary" disabled={!r.imageCount} onClick={() => copyZipLink(r.restaurantId)}>
                      Copy link ZIP
                    </Button>
                  </div>
                  {orders.map((o) => (
                    <div key={o.orderId} className="rounded-xl border border-gray-100 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{o.userName}</span>
                        <span className="text-xs text-ink-soft">
                          Đơn {vnd(o.total)} · tự gửi {vnd(o.sent)}
                        </span>
                      </div>
                      {o.paid !== o.sent && <p className="text-xs text-ink-soft">Ảnh lưu ở đơn này: {vnd(o.paid)} (có ảnh nộp hộ)</p>}
                      <PaymentList payments={o.payments} onEdit={setEditing} onDelete={finalized || r.closedAt ? undefined : remove} />
                    </div>
                  ))}
                  {orders.length === 0 && <p className="text-sm text-ink-soft">Không có đơn nào trong bộ lọc này.</p>}
                  {!finalized && !r.closedAt && (
                    <Button size="small" variant="secondary" fullWidth onClick={() => navigate(`/pay/${roundId}/${r.restaurantId}`)}>
                      + Gửi ảnh cho quán này
                    </Button>
                  )}
                </Card>
              );
            })}
          </>
        )}
      </div>
    </Page>
  );
}
