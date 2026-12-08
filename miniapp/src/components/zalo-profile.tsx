import { useState } from "react";
import { Button, useSnackbar } from "zmp-ui";

import { Card } from "@/components/ui";
import { useSession, useZaloProfile } from "@/lib/session";

const DISMISS_KEY = "zaloProfileCardDismissed";

/**
 * Explains why the app wants the Zalo name/avatar, then asks (Zalo review rule 6.1/6.3: ask in context,
 * with a purpose; declining must not block anything).
 * `dismissible`: home-page variant that hides for good after "Để sau".
 */
export function ZaloProfileCard({ dismissible = false }: { dismissible?: boolean }) {
  const { me } = useSession();
  const ask = useZaloProfile();
  const { openSnackbar } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return dismissible && localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  if (!me || hidden || (dismissible && me.zaloName)) return null;

  const allow = async () => {
    setBusy(true);
    const ok = await ask();
    setBusy(false);
    openSnackbar(
      ok
        ? { text: "Đã cập nhật tên & ảnh Zalo", type: "success" }
        : { text: "Bạn chưa cho phép – vẫn dùng app bình thường, có thể tự đặt tên trong mục Tôi", type: "info", duration: 4000 },
    );
  };
  const later = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
    setHidden(true);
  };

  return (
    <Card className="space-y-2">
      <p className="font-medium">{me.zaloName ? "Tên & ảnh Zalo" : "Dùng tên & ảnh Zalo của bạn?"}</p>
      <p className="text-xs text-gray-500">
        Để quán và admin biết đơn nào của ai, app có thể lấy tên và ảnh đại diện Zalo của bạn. Không bắt buộc: nếu từ chối, bạn vẫn dùng mọi chức
        năng và có thể tự đặt tên hiển thị.
      </p>
      <div className="flex gap-2">
        <Button size="small" loading={busy} onClick={allow}>
          {me.zaloName ? "Cập nhật từ Zalo" : "Cho phép"}
        </Button>
        {dismissible && (
          <Button size="small" variant="tertiary" onClick={later}>
            Để sau
          </Button>
        )}
      </div>
    </Card>
  );
}
