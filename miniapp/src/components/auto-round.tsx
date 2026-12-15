import { useState } from "react";
import { Button, useSnackbar } from "zmp-ui";

import { Card, inputCls, Toggle, useLoad } from "@/components/ui";
import { get, put } from "@/lib/api";
import type { RoundTimes } from "@/lib/types";

type AutoRound = { enabled: boolean; weekdays: number[]; times: RoundTimes };

const DAYS: [number, string][] = [
  [1, "T2"],
  [2, "T3"],
  [3, "T4"],
  [4, "T5"],
  [5, "T6"],
  [6, "T7"],
  [0, "CN"],
];

/** Admin: the round that opens by itself on the chosen weekdays (no need to open it in the app every day). */
export function AutoRoundCard({ onSaved }: { onSaved?: () => void }) {
  const { openSnackbar } = useSnackbar();
  const { data, setData } = useLoad(() => get<AutoRound>("/api/admin/auto-round"));
  const [edit, setEdit] = useState<AutoRound | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const v = edit ?? data;

  const save = async (next: Partial<AutoRound>) => {
    setBusy(true);
    try {
      setData(await put<AutoRound>("/api/admin/auto-round", next));
      setEdit(null);
      openSnackbar({ text: "Đã lưu lịch tự mở đợt", type: "success" });
      onSaved?.();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setBusy(false);
    }
  };
  const days = DAYS.filter(([d]) => v.weekdays.includes(d))
    .map(([, l]) => l)
    .join(", ");
  const time = (k: keyof RoundTimes, label: string) => (
    <label className="block space-y-1 text-xs text-ink-soft">
      {label}
      <input
        type="time"
        className={inputCls}
        value={v.times[k]}
        onChange={(e) => setEdit({ ...v, times: { ...v.times, [k]: e.target.value } })}
      />
    </label>
  );

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Tự mở đợt hằng ngày</p>
        <Toggle checked={data.enabled} disabled={busy} onChange={(on) => save({ enabled: on })} />
      </div>
      <p className="text-xs text-ink-soft">
        {data.enabled
          ? `${days || "Chưa chọn ngày"}: tự mở đơn ${data.times.openTime}, chốt ${data.times.softCloseTime}, khoá ${data.times.hardCloseTime}, với các quán bật "Tự có trong đợt". Vẫn sửa quán / giờ của hôm nay được như thường; xoá đợt hôm nay = nghỉ, không tự mở lại.`
          : "Đang tắt: admin tự tạo đợt mỗi ngày."}
      </p>
      {data.enabled && !edit && (
        <button className="text-sm font-medium text-brand-600" onClick={() => setEdit(data)}>
          Đổi ngày / giờ
        </button>
      )}
      {edit && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map(([d, l]) => {
              const on = v.weekdays.includes(d);
              return (
                <button
                  key={d}
                  onClick={() => setEdit({ ...v, weekdays: on ? v.weekdays.filter((x) => x !== d) : [...v.weekdays, d] })}
                  className={`h-9 min-w-[2.75rem] rounded-full border px-2 text-sm font-semibold ${on ? "border-brand-500 bg-brand-50 text-brand-600" : "border-gray-300 text-ink-soft"}`}
                >
                  {l}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {time("openTime", "Mở đơn")}
            {time("softCloseTime", "Chốt")}
            {time("hardCloseTime", "Khoá")}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {time("remindFromTime", "Nhắc voucher từ")}
            {time("voucherDeadlineTime", "Hạn voucher")}
          </div>
          <div className="flex gap-2">
            <Button size="small" variant="secondary" fullWidth onClick={() => setEdit(null)}>
              Huỷ
            </Button>
            <Button size="small" fullWidth loading={busy} onClick={() => save({ weekdays: v.weekdays, times: v.times })}>
              Lưu
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
