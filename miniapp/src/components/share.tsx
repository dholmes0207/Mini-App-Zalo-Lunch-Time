import { openShareSheet } from "zmp-sdk";
import { useSnackbar } from "zmp-ui";

import { copyText } from "@/lib/format";

/**
 * Send a text straight to a Zalo chat via Zalo's share sheet (pick a friend / group, send).
 * If the share sheet can't open (outside Zalo, old Zalo, testing limits) the text is copied instead.
 */
export function useShareText() {
  const { openSnackbar } = useSnackbar();
  return async (text: string) => {
    try {
      await openShareSheet({ type: "text", data: { text } });
    } catch {
      const ok = await copyText(text);
      openSnackbar({
        text: ok ? "Không mở được chia sẻ Zalo – đã copy, dán vào chat nhé" : "Không chia sẻ / copy được",
        type: ok ? "warning" : "error",
        duration: 4000,
      });
    }
  };
}
