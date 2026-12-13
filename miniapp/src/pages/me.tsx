import { useEffect, useState } from "react";
import { createShortcut, openShareSheet } from "zmp-sdk";
import { Avatar, Button, Page, useSnackbar } from "zmp-ui";

import { BotReminderCard } from "@/components/bot";
import { Card, Field, inputCls } from "@/components/ui";
import { ZaloProfileCard } from "@/components/zalo-profile";
import { LegalLinks } from "@/pages/legal";
import { fileUrl, put } from "@/lib/api";
import { APP_NAME } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Me } from "@/lib/types";

/**
 * Before publish, a plain shortcut / share card opens the LIVE version, which shows
 * "Ứng dụng đang trong giai đoạn phát triển". A shortcut with params env=TESTING opens the
 * Testing build instead (tested on Android 11/12/2026). The share card has no such option,
 * so it stays hidden until the app is published. Set to true after publish.
 */
const APP_PUBLISHED = false;

export default function MePage() {
  const { me, setMe } = useSession();
  const { openSnackbar } = useSnackbar();
  const [name, setName] = useState(me?.displayName ?? "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setName(me?.displayName ?? ""), [me?.displayName]);

  const save = async () => {
    setSaving(true);
    try {
      setMe(await put<Me>("/api/me/profile", { displayName: name.trim() || null }));
      openSnackbar({ text: "Đã lưu", type: "success" });
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const devUser = import.meta.env.VITE_DEV_USER as string | undefined;

  const addShortcut = async () => {
    try {
      await createShortcut(APP_PUBLISHED ? undefined : { params: { env: "TESTING" } });
      openSnackbar({
        text: "Đã thêm lối tắt ra màn hình chính. Chưa thấy biểu tượng? Vào Cài đặt điện thoại → Ứng dụng → Zalo, bật quyền tạo lối tắt rồi bấm lại.",
        type: "success",
        duration: 6000,
      });
    } catch (e) {
      openSnackbar({ text: `Không tạo được lối tắt: ${(e as Error).message}`, type: "error" });
    }
  };
  const shareApp = async () => {
    try {
      await openShareSheet({
        type: "zmp",
        data: { title: APP_NAME, description: "Đặt cơm trưa & gửi voucher", thumbnail: fileUrl("/static/icon.png") },
      });
    } catch (e) {
      openSnackbar({ text: `Không chia sẻ được: ${(e as Error).message}`, type: "error" });
    }
  };

  return (
    <Page className="bg-cream pb-28">
      <header className="safe-top relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-600 via-brand-500 to-[#F8934A] px-5 pb-16 text-white">
        <span className="pointer-events-none absolute -right-10 -top-6 h-44 w-44 rounded-full bg-white/10" />
        <div className="flex h-11 items-center pr-24 text-sm font-bold opacity-95">Tài khoản</div>
      </header>
      <div className="relative -mt-12 space-y-4 px-4">
        <Card className="flex items-center gap-4">
          <span className="rounded-full ring-4 ring-brand-50">
            <Avatar size={56} src={me?.avatarUrl ?? undefined}>
              {me?.name?.[0]}
            </Avatar>
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold">{me?.name}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
              <span className={`rounded-full px-2 py-0.5 font-semibold ${me?.role === "admin" ? "bg-brand-50 text-brand-700" : "bg-[#F1ECE7] text-ink-soft"}`}>
                {me?.role === "admin" ? "Admin" : "Thành viên"}
              </span>
              <span className="truncate">Zalo: {me?.zaloName ?? "chưa cho phép xem tên"}</span>
            </p>
          </div>
        </Card>

        <ZaloProfileCard />

        <Card className="space-y-3">
          <Field label="Tên hiển thị" hint="Tên này hiện trong danh sách đơn gửi quán. Để trống để dùng tên Zalo.">
            <input className={inputCls} value={name} maxLength={50} onChange={(e) => setName(e.target.value)} placeholder={me?.zaloName ?? ""} />
          </Field>
          <Button fullWidth loading={saving} onClick={save}>
            Lưu
          </Button>
        </Card>

        <BotReminderCard />

        <div className="space-y-2">
          <Button fullWidth variant="secondary" onClick={addShortcut}>
            Thêm lối tắt ra màn hình chính
          </Button>
          {APP_PUBLISHED && (
            <Button fullWidth variant="secondary" onClick={shareApp}>
              Chia sẻ app vào nhóm Zalo
            </Button>
          )}
        </div>

        <LegalLinks className="pt-2" />

        {devUser && (
          <Card className="space-y-2 border border-dashed border-amber-400">
            <p className="text-sm font-semibold text-amber-700">Chế độ thử trên trình duyệt</p>
            <p className="text-xs text-ink-soft">Đổi người dùng giả lập để thử nhiều tài khoản.</p>
            <div className="flex gap-2">
              {["admin", "nam", "lan", "huy"].map((u) => (
                <Button
                  key={u}
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    localStorage.setItem("devUser", u);
                    location.reload();
                  }}
                >
                  {u}
                </Button>
              ))}
            </div>
          </Card>
        )}
      </div>
    </Page>
  );
}
