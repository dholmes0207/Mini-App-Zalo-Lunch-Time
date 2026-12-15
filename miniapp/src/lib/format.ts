import type { RoundStatus } from "./types";

export const vnd = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "đ";

const VN_OFFSET = 7 * 3600 * 1000;

/** ISO -> "HH:mm" (VN time) */
export const hhmm = (iso: string) => new Date(Date.parse(iso) + VN_OFFSET).toISOString().slice(11, 16);

/** "2026-12-03" -> "Thứ Năm, 03/12/2026" */
export function longDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const names = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  return `${names[dow]}, ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

/** Today's date in VN as "YYYY-MM-DD" */
export const vnToday = () => new Date(Date.now() + VN_OFFSET).toISOString().slice(0, 10);

/** "in 12 phút", "1 giờ 5 phút" */
export function untilText(targetIso: string, nowMs: number) {
  const min = Math.max(0, Math.ceil((Date.parse(targetIso) - nowMs) / 60000));
  if (min < 60) return `${min} phút`;
  return `${Math.floor(min / 60)} giờ ${min % 60} phút`;
}

export const STATUS_LABEL: Record<RoundStatus, string> = {
  scheduled: "Chưa mở",
  open: "Đang nhận đơn",
  late: "Gia hạn (đơn muộn)",
  locked: "Đã khoá đơn",
  finalized: "Đã chốt ngày",
};

export const STATUS_COLOR: Record<RoundStatus, string> = {
  scheduled: "bg-[#F1ECE7] text-ink-soft",
  open: "bg-[#DDF3E4] text-[#1F7A45]",
  late: "bg-[#FFF0C2] text-[#8A5A00]",
  locked: "bg-[#FDE2DE] text-[#B4271B]",
  finalized: "bg-[#E3E8FF] text-[#3842A8]",
};

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

import type { PayStatus, PaymentFlag } from "./types";

export const PAY_LABEL: Record<PayStatus, string> = { none: "Chưa gửi voucher", short: "Còn thiếu", exact: "Đủ", over: "Thừa" };
export const PAY_COLOR: Record<PayStatus, string> = {
  none: "bg-gray-100 text-ink",
  short: "bg-red-100 text-red-700",
  exact: "bg-green-100 text-green-800",
  over: "bg-blue-100 text-blue-800",
};
export function payText(s: { status: PayStatus; diff: number }) {
  if (s.status === "short") return `Còn thiếu ${vnd(-s.diff)}`;
  if (s.status === "over") return `Thừa ${vnd(s.diff)}`;
  return PAY_LABEL[s.status];
}
export const FLAG_LABEL: Record<PaymentFlag, string> = {
  restaurant_unverified: "Chưa xác định được quán",
  date_mismatch: "Ngày dùng khác ngày đặt",
  date_unverified: "Không đọc được ngày",
  code_reused: "Mã đã có ở ảnh khác (lượt dùng khác)",
  manual_edit: "Người gửi đã sửa tay thông tin đọc từ ảnh",
};

/** Accepts "45000", "45.000", "45k" -> 45000; empty / invalid -> null. */
export function parsePrice(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/[.,\sđ]/g, "");
  if (!t) return null;
  const k = t.endsWith("k");
  const n = Number(k ? t.slice(0, -1) : t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(k ? n * 1000 : n);
}

/** "An, Bình, Chi +2" – who ordered at a restaurant. */
export function ordererNames(people: { name: string }[], max = 3) {
  const shown = people.slice(0, max).map((p) => p.name);
  return people.length > max ? `${shown.join(", ")} +${people.length - max}` : shown.join(", ");
}

/** "Cơm gà x2, Bún bò x1" */
export function dishList(items: { name: string; quantity: number }[], max = 99) {
  const shown = items.slice(0, max).map((i) => `${i.name} x${i.quantity}`);
  return items.length > max ? `${shown.join(", ")}, +${items.length - max} món` : shown.join(", ");
}
