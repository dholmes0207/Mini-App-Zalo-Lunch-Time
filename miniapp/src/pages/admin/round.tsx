import { useEffect, useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { Card, ErrorBox, Field, inputCls, Loading, StatusBadge, useLoad } from "@/components/ui";
import { del, get, patch, post } from "@/lib/api";
import { longDate } from "@/lib/format";
import type { Restaurant, Round, RoundTimes } from "@/lib/types";

const DEFAULT_TIMES: RoundTimes = {
  openTime: "09:45",
  softCloseTime: "10:30",
  hardCloseTime: "10:40",
  remindFromTime: "14:00",
  voucherDeadlineTime: "18:30",
};

const TIME_FIELDS: { key: keyof RoundTimes; label: string }[] = [
  { key: "openTime", label: "Mở nhận đơn" },
  { key: "softCloseTime", label: "Hết giờ (sau đó là đơn muộn)" },
  { key: "hardCloseTime", label: "Khoá đơn" },
  { key: "remindFromTime", label: "Bắt đầu nhắc voucher" },
  { key: "voucherDeadlineTime", label: "Hạn chót voucher" },
];

export default function RoundEditPage() {
  const { date = "" } = useParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();

  const { data, error, loading, reload } = useLoad(async () => {
    const [restaurants, rounds] = await Promise.all([get<Restaurant[]>("/api/admin/restaurants"), get<Round[]>("/api/admin/rounds")]);
    return { restaurants, round: rounds.find((r) => r.date === date) ?? null };
  }, [date]);

  const [selected, setSelected] = useState<number[]>([]);
  const [times, setTimes] = useState<RoundTimes>(DEFAULT_TIMES);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setSelected(data.round?.restaurantIds ?? []);
    setTimes(data.round?.times ?? DEFAULT_TIMES);
  }, [data]);

  const round = data?.round ?? null;
  const options = data?.restaurants.filter((r) => r.isActive || selected.includes(r.id)) ?? [];

  const run = async (fn: () => Promise<unknown>, ok: string, back = true) => {
    setSaving(true);
    try {
      await fn();
      openSnackbar({ text: ok, type: "success" });
      if (back) navigate(-1);
      else reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 5000 });
    } finally {
      setSaving(false);
    }
  };

  const save = () =>
    run(
      () => (round ? patch(`/api/admin/rounds/${round.id}`, { restaurantIds: selected, times }) : post("/api/admin/rounds", { date, restaurantIds: selected, times })),
      round ? "Đã lưu đợt" : "Đã tạo đợt đặt cơm",
    );

  const openNow = () => round && run(() => patch(`/api/admin/rounds/${round.id}`, { openNow: true }), "Đã mở nhận đơn", false);

  const remove = async () => {
    if (!round || !(await confirm("Xoá đợt này?", "Chỉ xoá được khi chưa có ai đặt."))) return;
    run(() => del(`/api/admin/rounds/${round.id}`), "Đã xoá đợt");
  };

  return (
    <Page className="has-header bg-gray-50 pb-10">
      <Header title={round ? "Sửa đợt đặt cơm" : "Tạo đợt đặt cơm"} />
      {confirmDialog}
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            <Card className="flex items-center justify-between">
              <span className="font-semibold">{longDate(date)}</span>
              {round && <StatusBadge status={round.status} />}
            </Card>

            <Card className="space-y-2">
              <p className="text-sm font-medium">Quán mở bán ({selected.length})</p>
              {options.length === 0 && (
                <p className="text-sm text-gray-500">
                  Chưa có quán nào.{" "}
                  <button className="underline" onClick={() => navigate("/admin/restaurants")}>
                    Thêm quán
                  </button>
                </p>
              )}
              {options.map((r) => (
                <label key={r.id} className="flex items-center gap-3 rounded-xl p-2 active:bg-gray-50">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[#F0582A]"
                    checked={selected.includes(r.id)}
                    onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                  />
                  <span>
                    {r.name} <span className="text-xs text-gray-500">({r.menu.filter((m) => m.isActive).length} món)</span>
                  </span>
                </label>
              ))}
            </Card>

            <Card className="space-y-3">
              {TIME_FIELDS.map((f) => (
                <Field key={f.key} label={f.label}>
                  <input
                    type="time"
                    className={inputCls}
                    value={times[f.key]}
                    onChange={(e) => setTimes((t) => ({ ...t, [f.key]: e.target.value }))}
                  />
                </Field>
              ))}
            </Card>

            <Button fullWidth loading={saving} disabled={!selected.length || saving} onClick={save}>
              {round ? "Lưu thay đổi" : "Tạo đợt"}
            </Button>
            {round?.status === "scheduled" && (
              <Button fullWidth variant="secondary" disabled={saving} onClick={openNow}>
                Mở nhận đơn ngay
              </Button>
            )}
            {round && (
              <Button fullWidth variant="tertiary" type="danger" disabled={saving} onClick={remove}>
                Xoá đợt
              </Button>
            )}
          </>
        )}
      </div>
    </Page>
  );
}
