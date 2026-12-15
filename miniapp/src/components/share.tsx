import { openShareSheet, openWebview } from "zmp-sdk";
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

/** The restaurant's Zalo number from its contact field ("0901 234 567", "+84 901…", "zalo.me/0901234567"), or null. */
export function zaloPhone(contact: string | null | undefined): string | null {
  if (!contact) return null;
  const m = contact.replace(/[\s.\-()]/g, "").match(/(?:\+?84|0)(\d{9})(?!\d)/);
  return m ? `0${m[1]}` : null;
}

/**
 * Send a text to one restaurant without picking it from the share sheet: copy the text, then open the Zalo chat
 * with the restaurant's number (Zalo only lets a Mini App pre-fill chats with its own users, so the text is pasted).
 */
export function useSendToPhone() {
  const { openSnackbar } = useSnackbar();
  return async (phone: string, text: string) => {
    const copied = await copyText(text);
    openSnackbar({
      text: copied ? "Đã copy danh sách – dán vào chat với quán rồi gửi" : "Không copy được – hãy copy text rồi gửi",
      type: copied ? "success" : "warning",
      duration: 5000,
    });
    const url = `https://zalo.me/${phone}`;
    try {
      await openWebview({ url });
    } catch {
      window.open(url, "_blank");
    }
  };
}
