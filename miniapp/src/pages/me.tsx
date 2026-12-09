import { useEffect, useState } from "react";
import { createShortcut, openShareSheet } from "zmp-sdk";
import { Avatar, Button, Header, Page, useSnackbar } from "zmp-ui";

import { Card, Field, inputCls } from "@/components/ui";
import { ZaloProfileCard } from "@/components/zalo-profile";
import { LegalLinks } from "@/pages/legal";
import { fileUrl, put } from "@/lib/api";
import { APP_NAME } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Me } from "@/lib/types";

/**
 * Shortcut + share card always open the LIVE (published) version. While the app is only
 * in Testing they show "Ứng dụng đang trong giai đoạn phát triển", so keep them hidden
 * until the app is published (confirmed on iOS 04/12/2026).
 */
const LAUNCH_SHORTCUTS_ENABLED = false;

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
      await createShortcut();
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
    <Page className="has-header bg-gray-50 pb-24">
      <Header title="Tài khoản" showBackIcon={false} />
      <div className="space-y-4 p-4">
        <Card className="flex items-center gap-3">
          <Avatar src={me?.avatarUrl ?? undefined}>{me?.name?.[0]}</Avatar>
          <div>
            <p className="font-semibold">{me?.name}</p>
            <p className="text-xs text-gray-500">
              {me?.role === "admin" ? "Admin" : "Thành viên"} · Zalo: {me?.zaloName ?? "chưa cho phép xem tên"}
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

        {LAUNCH_SHORTCUTS_ENABLED && (
        <Card className="space-y-2">
          <p className="font-medium">Mở app nhanh, không cần quét mã</p>
          <p className="text-xs text-gray-500">
            Thêm biểu tượng app ra màn hình điện thoại, hoặc gửi thẻ app vào nhóm Zalo (ghim tin nhắn đó lại để mọi người bấm vào là mở).
          </p>
          <Button fullWidth variant="secondary" onClick={addShortcut}>
            Thêm vào màn hình chính
          </Button>
          <Button fullWidth variant="secondary" onClick={shareApp}>
            Chia sẻ app vào nhóm Zalo
          </Button>
        </Card>
        )}

        <LegalLinks className="pt-2" />

        {devUser && (
          <Card className="space-y-2 border border-dashed border-amber-400">
            <p className="text-sm font-semibold text-amber-700">Chế độ thử trên trình duyệt</p>
            <p className="text-xs text-gray-600">Đổi người dùng giả lập để thử nhiều tài khoản.</p>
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
