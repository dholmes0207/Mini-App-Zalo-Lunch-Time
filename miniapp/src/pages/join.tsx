import { useState } from "react";
import { Button, Page } from "zmp-ui";

import { Card, inputCls } from "@/components/ui";
import { post } from "@/lib/api";
import { APP_NAME, OPERATOR } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Me } from "@/lib/types";
import { LegalLinks } from "@/pages/legal";

/**
 * Login screen of the internal app (Zalo review rule 6.4): new people enter the team code from an admin,
 * or wait until an admin approves them in Members.
 */
export default function JoinPage() {
  const { me, setMe, reload } = useSession();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      setMe(await post<Me>("/api/join", { code }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page className="bg-cream">
      <header className="safe-top relative overflow-hidden rounded-b-[36px] bg-gradient-to-br from-brand-600 via-brand-500 to-[#F8934A] px-6 pb-20 text-center text-white">
        <span className="pointer-events-none absolute -left-12 top-10 h-40 w-40 rounded-full bg-white/10" />
        <span className="pointer-events-none absolute -right-10 -bottom-10 h-44 w-44 rounded-full bg-white/10" />
        <div className="h-11" />
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-white/95 text-5xl shadow-lift">🍱</div>
        <h1 className="mt-4 text-2xl font-extrabold">Vào nhóm đặt cơm</h1>
        <p className="mt-1 text-sm text-white/85">{APP_NAME}</p>
      </header>
      <div className="relative -mt-12 space-y-4 px-4 pb-8">
        <Card className="space-y-3">
          <p className="text-center text-sm text-ink-soft">
            Ứng dụng đặt cơm trưa và gửi voucher cho quán, dành riêng cho thành viên nhóm, do {OPERATOR} vận hành. Nhập mã nhóm do admin nhóm cung
            cấp để bắt đầu.
          </p>
          <input
            className={`${inputCls} text-center text-lg uppercase tracking-widest`}
            value={code}
            maxLength={20}
            autoCapitalize="characters"
            placeholder="Mã nhóm"
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && code.trim() && join()}
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button fullWidth loading={busy} disabled={!code.trim() || busy} onClick={join}>
            Vào nhóm
          </Button>
          <p className="text-center text-xs text-ink-soft">
            Chưa có mã? Nhờ admin gửi mã, hoặc báo admin duyệt tài khoản “{me?.name}” trong mục Thành viên rồi bấm{" "}
            <button className="underline" onClick={reload}>
              kiểm tra lại
            </button>
            .
          </p>
        </Card>
        <LegalLinks />
      </div>
    </Page>
  );
}
