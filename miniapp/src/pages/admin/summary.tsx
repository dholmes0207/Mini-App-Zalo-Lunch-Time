import { useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { useShareText } from "@/components/share";
import { Card, Empty, ErrorBox, Loading, StatusBadge, Toggle, useLoad } from "@/components/ui";
import { get, post } from "@/lib/api";
import { copyText, longDate, vnd } from "@/lib/format";
import type { Me, RestaurantSummary, Summary } from "@/lib/types";

function RestaurantBlock({
  s,
  roundId,
  users,
  onToggleSent,
}: {
  s: RestaurantSummary;
  roundId: number;
  users: Me[];
  onToggleSent: (v: boolean) => void;
}) {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const share = useShareText();
  const [open, setOpen] = useState(false);
  const [addUser, setAddUser] = useState("");
  const ordered = new Set(s.orders.map((o) => o.userId));

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-lg font-semibold">{s.restaurantName}</p>
          {s.contact && <p className="text-xs text-gray-500">{s.contact}</p>}
        </div>
        <Toggle checked={s.sent} onChange={onToggleSent} label={s.sent ? "Đã gửi" : "Chưa gửi"} />
      </div>

      {s.orders.length === 0 ? (
        <p className="text-sm text-gray-500">Chưa có đơn.</p>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {s.dishes.map((d) => (
              <li key={d.name} className="flex justify-between">
                <span>{d.name}</span>
                <span className="font-semibold">x{d.quantity}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between border-t pt-2 text-sm">
            <span>
              {s.totalPortions} suất · {s.orders.length} người
            </span>
            <span className="font-semibold">{vnd(s.totalAmount)}</span>
          </div>
        </>
      )}

      <div className="grid grid-cols-3 gap-2">
        <Button size="small" disabled={!s.orders.length} onClick={() => share(s.text)}>
          Chia sẻ
        </Button>
        <Button
          size="small"
          variant="secondary"
          disabled={!s.orders.length}
          onClick={async () => openSnackbar({ text: (await copyText(s.text)) ? "Đã copy – dán vào Zalo cho quán" : "Không copy được", type: "success" })}
        >
          Copy text
        </Button>
        <Button size="small" variant="secondary" disabled={!s.orders.length} onClick={() => setOpen(!open)}>
          {open ? "Ẩn chi tiết" : "Chi tiết"}
        </Button>
      </div>

      {open && (
        <ul className="divide-y text-sm">
          {s.orders.map((o) => (
            <li key={o.id} className="flex items-start justify-between gap-2 py-2">
              <div>
                <p className="font-medium">
                  {o.userName} {o.isLate && <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">muộn</span>}
                </p>
                <p className="text-gray-600">
                  {o.items.map((i) => `${i.name} x${i.quantity}${i.note ? ` (${i.note})` : ""}`).join("; ")}
                </p>
                {o.note && <p className="text-xs text-gray-500">{o.note}</p>}
              </div>
              <button
                className="shrink-0 text-xs font-medium text-[#F0582A]"
                onClick={() => navigate(`/order/${s.restaurantId}?roundId=${roundId}&userId=${o.userId}`)}
              >
                Sửa
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2 border-t pt-3">
        <select className="min-w-0 flex-1 rounded-xl border border-gray-300 px-2 py-2 text-sm" value={addUser} onChange={(e) => setAddUser(e.target.value)}>
          <option value="">+ Đặt hộ thành viên…</option>
          {users
            .filter((u) => u.status === "active" && !ordered.has(u.id))
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
        </select>
        <Button
          size="small"
          variant="secondary"
          disabled={!addUser}
          onClick={() => navigate(`/order/${s.restaurantId}?roundId=${roundId}&userId=${addUser}`)}
        >
          Đặt
        </Button>
      </div>
    </Card>
  );
}

export default function SummaryPage() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const { data, error, loading, reload } = useLoad(async () => {
    const [summary, users] = await Promise.all([get<Summary>(`/api/admin/rounds/${roundId}/summary`), get<Me[]>("/api/admin/users")]);
    return { summary, users };
  }, [roundId]);

  const toggleSent = async (restaurantId: number, sent: boolean) => {
    try {
      await post(`/api/admin/rounds/${roundId}/restaurants/${restaurantId}/sent`, { sent });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const s = data?.summary;
  return (
    <Page className="has-header bg-gray-50 pb-10">
      <Header title="Tổng hợp đơn" />
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {s && (
          <>
            <Card className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{longDate(s.round.date)}</span>
                <StatusBadge status={s.round.status} />
              </div>
              <p className="text-sm text-gray-600">
                {s.totalOrders} đơn · {vnd(s.totalAmount)} · {s.round.sentRestaurantIds.length}/{s.restaurants.length} quán đã gửi
              </p>
              <div className="flex gap-4 text-xs text-gray-500">
                <button className="underline" onClick={reload}>
                  Làm mới
                </button>
                <button className="font-medium text-[#F0582A] underline" onClick={() => navigate(`/admin/vouchers/${s.round.id}`)}>
                  Theo dõi voucher →
                </button>
              </div>
            </Card>
            {s.restaurants.length === 0 && <Empty>Đợt này chưa có quán.</Empty>}
            {s.restaurants.map((r) => (
              <RestaurantBlock key={r.restaurantId} s={r} roundId={s.round.id} users={data!.users} onToggleSent={(v) => toggleSent(r.restaurantId, v)} />
            ))}
          </>
        )}
      </div>
    </Page>
  );
}
