import { useEffect, useState } from "react";
import { openMiniApp, openWebview } from "zmp-sdk";
import { Button, useSnackbar } from "zmp-ui";

import { useShareText } from "@/components/share";
import { Card, inputCls, useLoad } from "@/components/ui";
import { BASE, get, post } from "@/lib/api";
import { copyText } from "@/lib/format";
import { useSession } from "@/lib/session";

export const MINI_APP_ID = "3634493167333112453";
/** Zalo version number of this build (set at deploy: VITE_APP_VERSION=26). Missing in local dev. */
export const BUILT_VERSION = Number(import.meta.env.VITE_APP_VERSION) || null;
/** Fixed link that always opens the newest version (the server redirects). */
export const FIXED_LINK = `${BASE || "https://lunch-time.dholmes-leo.workers.dev"}/app`;

type AppVersion = { latest: number | null; link: string | null; env: "TESTING" | "LIVE" | null };

/** Open the newest version (from an old link / home-screen shortcut). */
async function openNewest(v: AppVersion) {
  try {
    await openMiniApp({ appId: MINI_APP_ID, params: v.env === "LIVE" || !v.latest ? {} : { env: "TESTING", version: String(v.latest) } });
  } catch {
    if (v.link) await openWebview({ url: v.link });
  }
}

/**
 * Report this build's version (the server keeps the newest, used by the fixed link) and, when a newer one exists,
 * offer to open it – so an old shortcut or link still leads to the newest version.
 */
export function UpdateBanner() {
  const { me } = useSession();
  const [v, setV] = useState<AppVersion | null>(null);
  useEffect(() => {
    if (!me || me.pending) return;
    (BUILT_VERSION ? post<AppVersion>("/api/app-version", { version: BUILT_VERSION }) : get<AppVersion>("/api/app-version"))
      .then((r) => {
        setV(r);
        if (!BUILT_VERSION || !r.latest || r.latest <= BUILT_VERSION) return;
        // jump to the newest version by itself once; the banner stays if Zalo does not allow it
        const key = `autoOpened:${r.latest}`;
        try {
          if (sessionStorage.getItem(key)) return;
          sessionStorage.setItem(key, "1");
        } catch {
          return;
        }
        void openNewest(r).catch(() => undefined);
      })
      .catch(() => undefined);
  }, [me?.id, me?.pending]);

  if (!v?.latest || !BUILT_VERSION || v.latest <= BUILT_VERSION) return null;
  return (
    <div className="flex items-center gap-3 rounded-2.5xl bg-[#E3E8FF] p-3 text-sm text-[#2A3290]">
      <span className="min-w-0 flex-1">
        <b className="block">Đã có bản mới hơn</b>
        Bạn đang mở bản cũ (v{BUILT_VERSION}). Mở bản mới v{v.latest} để có các tính năng mới.
      </span>
      <Button size="small" onClick={() => openNewest(v).catch(() => undefined)}>
        Mở bản mới
      </Button>
    </div>
  );
}

/** Admin: the fixed link to send to everyone once (always opens the newest version). Owner can fix the number. */
export function AppLinkCard() {
  const { me } = useSession();
  const { openSnackbar } = useSnackbar();
  const share = useShareText();
  const { data, setData } = useLoad(() => get<AppVersion>("/api/app-version"));
  const [fix, setFix] = useState("");
  if (!data) return null;

  const setVersion = async () => {
    try {
      setData(await post<AppVersion>("/api/app-version", { version: Number(fix), force: true }));
      setFix("");
      openSnackbar({ text: "Đã đặt phiên bản cho link cố định", type: "success" });
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Card className="space-y-2">
      <p className="font-medium">Link mở app cố định</p>
      <p className="text-xs text-ink-soft">
        Gửi link này một lần: luôn mở bản mới nhất{data.latest ? ` (hiện là v${data.latest})` : ""}, không cần gửi lại sau mỗi lần cập nhật. Người dùng
        tester vẫn cần được mời trong console Zalo.
      </p>
      <p className="break-all rounded-lg bg-cream px-3 py-2 font-mono text-xs">{FIXED_LINK}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="small"
          variant="secondary"
          onClick={async () => openSnackbar({ text: (await copyText(FIXED_LINK)) ? "Đã copy link" : "Không copy được", type: "success" })}
        >
          Copy link
        </Button>
        <Button size="small" onClick={() => share(`Mở app đặt cơm trưa (luôn là bản mới nhất): ${FIXED_LINK}`)}>
          Chia sẻ
        </Button>
      </div>
      {me?.isOwner && (
        <div className="flex gap-2 pt-1">
          <input
            className={inputCls}
            inputMode="numeric"
            placeholder="Sửa số phiên bản (vd 26)"
            value={fix}
            onChange={(e) => setFix(e.target.value.replace(/[^\d]/g, ""))}
          />
          <Button size="small" variant="secondary" disabled={!fix} onClick={setVersion}>
            Đặt
          </Button>
        </div>
      )}
    </Card>
  );
}
