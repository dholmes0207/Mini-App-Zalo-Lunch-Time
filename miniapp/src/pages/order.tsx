import { useEffect, useMemo, useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSearchParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { ImageViewer } from "@/components/images";
import { Card, ErrorBox, inputCls, Loading, SectionTitle, Stepper, Thumb, useLoad } from "@/components/ui";
import { del, fileUrl, get, put } from "@/lib/api";
import { dishList, vnd } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Order, Restaurant, Round, Summary, Today } from "@/lib/types";

type Line = { quantity: number; note: string };

type Ctx = {
  round: Round;
  restaurant: Restaurant;
  existing: Order | null;
  userName?: string;
  /** Everyone who ordered at this restaurant so far, with their dishes (no prices). */
  people: { userId: number; name: string; items: { menuItemId: number | null; name: string; quantity: number }[] }[];
  /** Distinct people who ordered anywhere today. */
  peopleCount: number;
};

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
  const { me } = useSession();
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
      const people = (rs?.orders ?? []).map((o) => ({
        userId: o.userId,
        name: o.userName,
        items: o.items.map((i) => ({ menuItemId: i.menuItemId, name: i.name, quantity: i.quantity })),
      }));
      const peopleCount = new Set(summary.restaurants.reduce<number[]>((ids, r) => ids.concat(r.orders.map((o) => o.userId)), [])).size;
      return { round: summary.round, restaurant, existing, userName: existing?.userName, people, peopleCount };
    }
    const today = await get<Today>("/api/today");
    if (!today.round) throw new Error("Hôm nay chưa có đợt đặt cơm");
    const restaurant = today.restaurants.find((r) => r.id === restaurantId);
    if (!restaurant) throw new Error("Quán này không mở bán hôm nay");
    return {
      round: today.round,
      restaurant,
      existing: today.myOrders.find((o) => o.restaurantId === restaurantId) ?? null,
      people: today.orderers?.restaurants.find((r) => r.restaurantId === restaurantId)?.people ?? [],
      peopleCount: today.orderers?.peopleCount ?? 0,
    };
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

  /** How many portions of each dish have been ordered here so far, so people can follow each other's picks. */
  const portions = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of data?.people ?? []) for (const i of p.items) if (i.menuItemId !== null) m.set(i.menuItemId, (m.get(i.menuItemId) ?? 0) + i.quantity);
    return m;
  }, [data]);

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
    <Page className="has-header bg-cream pb-40">
      <Header title="Đặt món" />
      {confirmDialog}
      {zoom && <ImageViewer src={zoom} onClose={() => setZoom(null)} />}
      <div className="space-y-3 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            {adminMode && (
              <div className="rounded-2xl bg-[#E3E8FF] p-3 text-sm text-[#3842A8]">
                Admin đang sửa đơn của <b>{data.userName ?? `thành viên #${adminUserId}`}</b>
              </div>
            )}
            <Card className="flex items-center gap-3">
              <Thumb
                src={menu.find((m) => m.imageUrl)?.imageUrl ? fileUrl(menu.find((m) => m.imageUrl)!.imageUrl!) : null}
                name={data.restaurant.name}
                size={52}
              />
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold">{data.restaurant.name}</p>
                <p className="text-xs text-ink-soft">
                  {menu.length} món{data.existing ? " · bạn đã đặt ở quán này" : ""}
                </p>
              </div>
            </Card>
            <Card className="space-y-2 p-3">
              <p className="text-sm">
                👥 <b>{data.people.length}</b> người đã đặt quán này
                {data.peopleCount > 0 && <span className="text-ink-soft"> · {data.peopleCount} người đặt hôm nay</span>}
              </p>
              {data.people.length > 0 ? (
                <ul className="divide-y divide-[#F1ECE7] text-sm">
                  {data.people.map((p) => (
                    <li key={p.userId} className="py-1.5">
                      <span className={`font-semibold ${p.userId === me?.id ? "text-brand-700" : ""}`}>
                        {p.name}
                        {p.userId === me?.id && " (bạn)"}
                      </span>
                      <span className="text-ink-soft">: {dishList(p.items)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-soft">Chưa có ai đặt quán này.</p>
              )}
            </Card>
            {!editable && <div className="rounded-2xl bg-[#F1ECE7] p-3 text-sm text-ink-soft">Hiện không thể đặt hoặc sửa đơn.</div>}
            {menu.length === 0 && <Card>Quán chưa có món nào.</Card>}
            {menu.length > 0 && <SectionTitle>Thực đơn</SectionTitle>}
            {menu.map((m) => {
              const l = lines[m.id] ?? { quantity: 0, note: "" };
              const picked = l.quantity > 0;
              return (
                <Card key={m.id} className={`space-y-3 p-3 transition ${picked ? "outline outline-2 outline-brand-500/70" : ""}`}>
                  <div className="flex gap-3">
                    <button className="shrink-0" disabled={!m.imageUrl} onClick={() => m.imageUrl && setZoom(fileUrl(m.imageUrl))}>
                      <Thumb src={m.imageUrl ? fileUrl(m.imageUrl) : null} name={m.name} size={84} />
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <p className="font-bold leading-snug">
                        {m.name} {!m.isActive && <span className="text-xs font-normal text-ink-faint">(đã ẩn)</span>}
                      </p>
                      {m.description && <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{m.description}</p>}
                      {!!portions.get(m.id) && (
                        <span className="mt-1 inline-block self-start rounded-full bg-[#F6F0EB] px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                          👥 đã đặt {portions.get(m.id)} suất
                        </span>
                      )}
                      <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                        <span className="tabular text-base font-extrabold text-brand-600">{vnd(m.price)}</span>
                        {editable ? (
                          <Stepper value={l.quantity} onChange={(q) => setLine(m.id, { quantity: q })} />
                        ) : (
                          picked && <span className="rounded-full bg-brand-50 px-2.5 py-1 text-sm font-bold text-brand-700">×{l.quantity}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {picked && editable && (
                    <input
                      className={`${inputCls} py-2 text-sm`}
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
              <Card className="space-y-2">
                <p className="text-sm font-semibold">Ghi chú cho cả đơn</p>
                <textarea
                  className={`${inputCls} text-sm`}
                  rows={2}
                  placeholder="Không bắt buộc"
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
        <div className="fixed inset-x-0 bottom-0 z-10 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center gap-3 rounded-[22px] bg-ink p-2 pl-4 text-white shadow-[0_12px_32px_-12px_rgba(36,23,15,0.6)]">
            <span className="relative text-2xl">
              🛍️
              {count > 0 && (
                <span className="absolute -right-2 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold">
                  {count}
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] text-white/60">{count ? `${count} món` : "Chưa chọn món"}</span>
              <span className="tabular block text-lg font-extrabold leading-tight">{vnd(total)}</span>
            </span>
            <Button loading={saving} disabled={count === 0 || saving} onClick={save}>
              {data.existing ? "Cập nhật đơn" : "Đặt món"}
            </Button>
          </div>
        </div>
      )}
    </Page>
  );
}
