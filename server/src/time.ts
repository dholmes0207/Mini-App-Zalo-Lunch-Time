/** All business times are Vietnam local time (UTC+7, no DST). */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export const DEFAULT_TIMES = {
  openTime: "09:45",
  softCloseTime: "10:15",
  hardCloseTime: "10:30",
  remindFromTime: "14:00",
  voucherDeadlineTime: "18:30",
} as const;

export type RoundTimes = { [K in keyof typeof DEFAULT_TIMES]: string };

export type RoundStatus = "scheduled" | "open" | "late" | "locked" | "finalized";

/** "2026-12-03" + "09:45" (VN) -> ISO UTC string */
export function vnToIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+07:00`).toISOString();
}

/** ISO -> "HH:mm" in VN time */
export function isoToVnTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + VN_OFFSET_MS);
  return d.toISOString().slice(11, 16);
}

/** Day of week of a "YYYY-MM-DD" date: 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/** Current VN calendar date "YYYY-MM-DD" */
export function vnDate(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** "2026-12-03" -> "03/12/2026" */
export function displayDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

export function roundStatus(
  r: { open_at: string; soft_close_at: string; hard_close_at: string; finalized_at: string | null },
  now: Date,
): RoundStatus {
  if (r.finalized_at) return "finalized";
  const t = now.getTime();
  if (t < Date.parse(r.open_at)) return "scheduled";
  if (t < Date.parse(r.soft_close_at)) return "open";
  if (t < Date.parse(r.hard_close_at)) return "late";
  return "locked";
}

export function formatVnd(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "đ";
}
