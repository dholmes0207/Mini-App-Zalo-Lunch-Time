import { useEffect, useMemo, useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSearchParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { ImageViewer } from "@/components/images";
import { Card, ErrorBox, inputCls, Loading, Stepper, useLoad } from "@/components/ui";
import { del, fileUrl, get, put } from "@/lib/api";
import { vnd } from "@/lib/format";
import type { Order, Restaurant, Round, Summary, Today } from "@/lib/types";

type Line = { quantity: number; note: string };

type Ctx = { round: Round; restaurant: Restaurant; existing: Order | null; userName?: string };

/**
 * Order screen for one restaurant.
 * - Normal user: /order/:restaurantId (today's round)
 * - Admin editing someone else: /order/:restaurantId?roundId=..&userId=..  (allowed after lock)
 */
export default function OrderPage() {
  const params = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const restaurantId = Number(params.restaurantId);
  const adminUserId = search.get("userId") ? Number(search.get("userId")) : null;
  const adminRoundId = search.get("roundId") ? Number(search.get("roundId")) : null;
  const adminMode = adminUserId !== null && adminRoundId !== null;

  const { data, error, loading, reload } = useLoad<Ctx>(async () => {
    if (adminMode) {
      const [summary, restaurants] = await Promise.all([
        get<Summary>(`/api/admin/rounds/${adminRoundId}/summary`),
        get<Restaurant[]>("/api/admin/restaurants"),
      ]);
      const restaurant = restaurants.find((r) => r.id === restaurantId);
      if (!restaurant) throw new Error("Không tìm thấy quán");
      const rs = summary.restaurants.find((r) => r.restaurantId === restaurantId);
      const existing = rs?.orders.find((o) => o.userId === adminUserId) ?? null;
      return { round: summary.round, restaurant, existing, userName: existing?.userName };
    }
    const today = await get<Today>("/api/today");
    if (!today.round) throw new Error("Hôm nay chưa có đợt đặt cơm");
    const restaurant = today.restaurants.find((r) => r.id === restaurantId);
    if (!restaurant) throw new Error("Quán này không mở bán hôm nay");
    return { round: today.round, restaurant, existing: today.myOrders.find((o) => o.restaurantId === restaurantId) ?? null };
  }, [restaurantId, adminUserId, adminRoundId]);

  const [lines, setLines] = useState<Record<number, Line>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);

  // Pre-fill from the existing order (aggregate duplicate menu items).
  useEffect(() => {
    if (!data) return;
    const init: Record<number, Line> = {};
    for (const it of data.existing?.items ?? []) {
      if (it.menuItemId == null) continue;
      const cur = init[it.menuItemId] ?? { quantity: 0, note: "" };
      init[it.menuItemId] = { quantity: cur.quantity + it.quantity, note: [cur.note, it.note].filter(Boolean).join("; ") };
    }
    setLines(init);
    setNote(data.existing?.note ?? "");
  }, [data]);

  const menu = useMemo(() => {
    if (!data) return [];
    // show hidden items only if they're already in the order (admin editing old orders)
    return data.restaurant.menu.filter((m) => m.isActive || lines[m.id]?.quantity);
  }, [data, lines]);

  const total = menu.reduce((s, m) => s + m.price * (lines[m.id]?.quantity ?? 0), 0);
  const count = Object.values(lines).reduce((s, l) => s + l.quantity, 0);
  const status = data?.round.status;
  const editable = adminMode ? status !== "finalized" : status === "open" || status === "late";

  const setLine = (id: number, patch: Partial<Line>) =>
    setLines((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { quantity: 0, note: "" }), ...patch } }));

  const save = async () => {
    if (!data) return;
    const items = Object.entries(lines)
      .filter(([, l]) => l.quantity > 0)
      .map(([id, l]) => ({ menuItemId: Number(id), quantity: l.quantity, note: l.note.trim() || null }));
    setSaving(true);
    try {
      if (adminMode) {
        await put(`/api/admin/rounds/${data.round.id}/orders`, { userId: adminUserId, restaurantId, items, note: note.trim() || null });
      } else {
        await put(`/api/rounds/${data.round.id}/orders/${restaurantId}`, { items, note: note.trim() || null });
      }
      openSnackbar({ text: data.existing ? "Đã cập nhật đơn" : "Đặt món thành công 🎉", type: "success" });
      navigate(-1);
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    if (!data?.existing || !(await confirm("Huỷ đơn này?"))) return;
    try {
      await del(adminMode ? `/api/admin/orders/${data.existing.id}` : `/api/orders/${data.existing.id}`);
      openSnackbar({ text: "Đã huỷ đơn", type: "success" });
      navigate(-1);
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Page className="has-header bg-gray-50 pb-40">
      <Header title={data?.restaurant.name ?? "Đặt món"} />
      {confirmDialog}
      {zoom && <ImageViewer src={zoom} onClose={() => setZoom(null)} />}
      <div className="space-y-3 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            {adminMode && (
              <div className="rounded-xl bg-blue-50 p-3 text-sm text-blue-800">
                Admin đang sửa đơn của <b>{data.userName ?? `thành viên #${adminUserId}`}</b>
              </div>
            )}
            {!editable && <div className="rounded-xl bg-gray-100 p-3 text-sm text-gray-700">Hiện không thể đặt hoặc sửa đơn.</div>}
            {menu.length === 0 && <Card>Quán chưa có món nào.</Card>}
            {menu.map((m) => {
              const l = lines[m.id] ?? { quantity: 0, note: "" };
              return (
                <Card key={m.id} className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    {m.imageUrl && (
                      <img
                        src={fileUrl(m.imageUrl)}
                        alt=""
                        loading="lazy"
                        className="h-16 w-16 shrink-0 rounded-xl object-cover"
                        onClick={() => setZoom(fileUrl(m.imageUrl!))}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {m.name} {!m.isActive && <span className="text-xs text-gray-500">(đã ẩn)</span>}
                      </p>
                      {m.description && <p className="text-xs text-gray-500">{m.description}</p>}
                      <p className="text-sm font-semibold text-[#F0582A]">{vnd(m.price)}</p>
                    </div>
                    {editable ? (
                      <Stepper value={l.quantity} onChange={(q) => setLine(m.id, { quantity: q })} />
                    ) : (
                      l.quantity > 0 && <span className="font-semibold">x{l.quantity}</span>
                    )}
                  </div>
                  {l.quantity > 0 && editable && (
                    <input
                      className={inputCls}
                      placeholder="Ghi chú món (vd: ít cơm, không hành)"
                      value={l.note}
                      maxLength={200}
                      onChange={(e) => setLine(m.id, { note: e.target.value })}
                    />
                  )}
                </Card>
              );
            })}
            {editable && (
              <Card>
                <textarea
                  className={inputCls}
                  rows={2}
                  placeholder="Ghi chú cho cả đơn (không bắt buộc)"
                  value={note}
                  maxLength={300}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Card>
            )}
            {data.existing && editable && (
              <Button variant="tertiary" type="danger" fullWidth onClick={cancel}>
                Huỷ đơn ở quán này
              </Button>
            )}
          </>
        )}
      </div>

      {data && editable && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="text-gray-600">{count} món</span>
            <span className="text-lg font-bold tabular-nums">{vnd(total)}</span>
          </div>
          <Button fullWidth loading={saving} disabled={count === 0 || saving} onClick={save}>
            {data.existing ? "Cập nhật đơn" : "Đặt món"}
          </Button>
        </div>
      )}
    </Page>
  );
}
