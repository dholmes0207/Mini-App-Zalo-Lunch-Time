import { useState } from "react";
import { Button, Header, Page } from "zmp-ui";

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
    <Page className="has-header bg-gray-50">
      <Header title={APP_NAME} showBackIcon={false} />
      <div className="space-y-4 p-4 pt-8">
        <div className="space-y-1 text-center">
          <p className="text-4xl">🍱</p>
          <h1 className="text-xl font-bold">Vào nhóm đặt cơm</h1>
          <p className="text-sm text-gray-600">
            {APP_NAME} là ứng dụng đặt cơm trưa và gửi voucher cho quán dành riêng cho thành viên nhóm, do {OPERATOR} vận hành. Nhập mã nhóm do
            admin nhóm cung cấp để bắt đầu.
          </p>
        </div>
        <Card className="space-y-3">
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
          <p className="text-center text-xs text-gray-500">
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
