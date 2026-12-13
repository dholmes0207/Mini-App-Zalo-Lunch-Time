import { useState } from "react";
import { Button, useSnackbar } from "zmp-ui";

import { Card, inputCls, Toggle, useLoad } from "@/components/ui";
import { del, get, patch, post } from "@/lib/api";
import { copyText } from "@/lib/format";

type MyBot = { enabled: boolean; botName: string | null; linked: boolean; muted: boolean; code?: string; expiresAt?: string };
type AdminBot = {
  enabled: boolean;
  botName: string | null;
  webhookUrl: string | null;
  linkedCount: number;
  sentThisMonth: number;
  monthlyLimit: number;
  lastError: { at: string; code: number | null; description: string } | null;
};

/**
 * Member: link their Zalo chat with the team's Zalo Bot to get reminders (order opens, closing soon,
 * voucher not sent). Hidden when the server has no bot.
 */
export function BotReminderCard() {
  const { openSnackbar } = useSnackbar();
  const { data, setData } = useLoad(() => get<MyBot>("/api/me/bot"));
  const [busy, setBusy] = useState(false);
  if (!data?.enabled || !data.botName) return null;

  const run = async (fn: () => Promise<MyBot>) => {
    setBusy(true);
    try {
      setData(await fn());
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setBusy(false);
    }
  };
  const bot = `“${data.botName}”`;

  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Nhắc giờ qua Zalo</p>
        {data.linked && (
          <Toggle checked={!data.muted} disabled={busy} onChange={(on) => run(() => patch<MyBot>("/api/me/bot", { muted: !on }))} />
        )}
      </div>

      {data.linked ? (
        <>
          <p className="text-xs text-ink-soft">
            {data.muted
              ? "Đang tắt. Bật lại để nhận tin nhắc."
              : `Bot ${bot} sẽ nhắn bạn khi mở đặt cơm, gần giờ chốt (nếu bạn chưa đặt) và khi chưa gửi voucher.`}
          </p>
          <button className="text-xs text-ink-faint underline" disabled={busy} onClick={() => run(() => del<MyBot>("/api/me/bot"))}>
            Huỷ kết nối
          </button>
        </>
      ) : data.code ? (
        <>
          <p className="text-xs text-ink-soft">
            Trên Zalo, tìm bot {bot} và gửi mã này cho bot. Mã dùng được 30 phút.
          </p>
          <div className="flex items-center gap-2">
            <span className="tabular flex-1 rounded-xl bg-brand-50 py-2 text-center text-2xl font-extrabold tracking-[0.3em] text-brand-700">{data.code}</span>
            <Button
              size="small"
              variant="secondary"
              onClick={async () => openSnackbar({ text: (await copyText(data.code!)) ? "Đã copy mã" : "Không copy được", type: "success" })}
            >
              Copy
            </Button>
          </div>
          <Button
            fullWidth
            size="small"
            variant="tertiary"
            loading={busy}
            onClick={() =>
              run(async () => {
                const s = await get<MyBot>("/api/me/bot");
                if (s.linked) {
                  openSnackbar({ text: "Đã kết nối, bot sẽ nhắc bạn qua Zalo", type: "success" });
                  return s;
                }
                openSnackbar({ text: "Chưa nhận được mã. Gửi đúng mã cho bot rồi thử lại.", type: "info" });
                return { ...s, code: data.code, expiresAt: data.expiresAt };
              })
            }
          >
            Đã gửi mã, kiểm tra lại
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-ink-soft">
            Nhận tin nhắn Zalo khi mở đặt cơm, sắp chốt đơn và khi quên gửi voucher. Tin do bot tự động {bot} gửi, có thể tắt bất cứ lúc nào.
          </p>
          <Button fullWidth size="small" variant="secondary" loading={busy} onClick={() => run(() => post<MyBot>("/api/me/bot/code", {}))}>
            Lấy mã kết nối
          </Button>
        </>
      )}
    </Card>
  );
}

/** Admin: register the webhook once, see usage against the monthly quota, send a test message. */
export function BotAdminCard() {
  const { openSnackbar } = useSnackbar();
  const { data, setData } = useLoad(() => get<AdminBot>("/api/admin/bot"));
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;

  const setup = async () => {
    setBusy(true);
    try {
      setData(await post<AdminBot>("/api/admin/bot/setup", { name: (name ?? data.botName ?? "").trim() || null }));
      setName(null);
      openSnackbar({ text: "Đã kết nối Zalo Bot", type: "success" });
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 5000 });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    try {
      await post("/api/admin/bot/test", {});
      openSnackbar({ text: "Đã gửi tin thử, xem trong Zalo", type: "success" });
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 5000 });
    }
  };

  return (
    <Card className="space-y-2">
      <p className="font-medium">Zalo Bot nhắc giờ</p>
      {!data.enabled ? (
        <p className="text-xs text-ink-soft">Chưa bật. Cần đặt token của bot vào máy chủ (ZALO_BOT_TOKEN).</p>
      ) : (
        <>
          <p className="text-xs text-ink-soft">
            {data.webhookUrl ? `Đã kết nối · ${data.linkedCount} người nhận nhắc` : "Có token nhưng chưa kết nối. Nhập tên bot rồi bấm Kết nối."} · Tháng này đã gửi{" "}
            {data.sentThisMonth}/{data.monthlyLimit} tin.
          </p>
          <input
            className={inputCls}
            placeholder="Tên bot để mọi người tìm trên Zalo"
            value={name ?? data.botName ?? ""}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="flex gap-2">
            <Button size="small" fullWidth loading={busy} onClick={setup}>
              {data.webhookUrl ? "Lưu / kết nối lại" : "Kết nối"}
            </Button>
            {data.webhookUrl && (
              <Button size="small" fullWidth variant="secondary" onClick={test}>
                Gửi thử cho tôi
              </Button>
            )}
          </div>
          {data.lastError && (
            <p className="text-xs text-red-600">
              Lỗi gần nhất (mã {data.lastError.code ?? "?"}): {data.lastError.description}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
