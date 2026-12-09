import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Spinner } from "zmp-ui";
import { STATUS_COLOR, STATUS_LABEL } from "@/lib/format";
import type { RoundStatus } from "@/lib/types";

/** Load data on mount; returns { data, error, loading, reload, setData }. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      setData(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Re-render every `ms` (for countdowns). */
export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2.5xl bg-white p-4 shadow-card ${className}`}>{children}</div>;
}

/** Small uppercase heading above a group of cards. */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-end justify-between px-1 pt-1">
      <h2 className="text-[13px] font-bold uppercase tracking-wider text-ink-soft">{children}</h2>
      {right && <span className="text-xs text-ink-faint">{right}</span>}
    </div>
  );
}

/** Inline chevron (doesn't depend on the zmp icon font). */
export function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`h-5 w-5 shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path d="M8 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const TILE_COLORS = ["bg-[#FFE2D2] text-[#B23812]", "bg-[#DDF3E4] text-[#1F7A45]", "bg-[#FFF0C2] text-[#8A5A00]", "bg-[#E3E8FF] text-[#3842A8]", "bg-[#F9DDEB] text-[#9C2A62]"];

/** Square picture for a restaurant / dish: the photo if there is one, else a coloured tile with an initial. */
export function Thumb({ src, name, size = 56, className = "" }: { src?: string | null; name: string; size?: number; className?: string }) {
  const style = { width: size, height: size };
  if (src) return <img src={src} alt="" loading="lazy" style={style} className={`shrink-0 rounded-2xl object-cover ${className}`} />;
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span style={style} className={`flex shrink-0 items-center justify-center rounded-2xl text-xl font-extrabold ${TILE_COLORS[h % TILE_COLORS.length]} ${className}`}>
      {name.trim()[0]?.toUpperCase() ?? "?"}
    </span>
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-16">
      <Spinner visible />
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
      <p>{message}</p>
      {onRetry && (
        <button className="mt-2 font-medium underline" onClick={onRetry}>
          Thử lại
        </button>
      )}
    </div>
  );
}

export function Empty({ children, icon = "🍚" }: { children: ReactNode; icon?: string }) {
  return (
    <div className="py-8 text-center text-sm text-ink-soft">
      <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-3xl">{icon}</div>
      {children}
    </div>
  );
}

export function StatusBadge({ status }: { status: RoundStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_COLOR[status]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="block text-xs text-ink-soft">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl border border-[#EADFD6] bg-white px-3 py-2.5 text-base outline-none placeholder:text-ink-faint focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 disabled:bg-gray-100";

export function Stepper({ value, onChange, max = 50 }: { value: number; onChange: (v: number) => void; max?: number }) {
  const btn = "flex h-8 w-8 items-center justify-center rounded-full text-lg font-bold leading-none transition active:scale-90 disabled:opacity-30";
  if (value <= 0) {
    return (
      <button
        className="flex h-8 items-center gap-1 rounded-full bg-brand-500 px-3 text-sm font-semibold text-white shadow-lift transition active:scale-95"
        onClick={() => onChange(1)}
        aria-label="Thêm"
      >
        <span className="text-lg leading-none">+</span> Thêm
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1 rounded-full bg-brand-50 p-0.5">
      <button className={`${btn} bg-white text-brand-600 shadow-sm`} onClick={() => onChange(value - 1)} aria-label="Giảm">
        −
      </button>
      <span className="tabular w-6 text-center font-bold text-brand-700">{value}</span>
      <button className={`${btn} bg-brand-500 text-white`} disabled={value >= max} onClick={() => onChange(value + 1)} aria-label="Tăng">
        +
      </button>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 text-sm disabled:opacity-50"
    >
      <span className={`relative h-6 w-11 rounded-full transition ${checked ? "bg-brand-500" : "bg-[#E2D8D0]"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}
