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
  return <div className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 ${className}`}>{children}</div>;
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

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-10 text-center text-sm text-gray-500">{children}</div>;
}

export function StatusBadge({ status }: { status: RoundStatus }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COLOR[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-base outline-none focus:border-[#F0582A] focus:ring-2 focus:ring-[#F0582A]/20 disabled:bg-gray-100";

export function Stepper({ value, onChange, max = 50 }: { value: number; onChange: (v: number) => void; max?: number }) {
  const btn = "flex h-9 w-9 items-center justify-center rounded-full text-lg font-semibold disabled:opacity-30";
  return (
    <div className="flex items-center gap-2">
      <button className={`${btn} bg-gray-100 text-gray-700`} disabled={value <= 0} onClick={() => onChange(value - 1)} aria-label="Giảm">
        −
      </button>
      <span className="w-6 text-center font-semibold tabular-nums">{value}</span>
      <button className={`${btn} bg-[#F0582A] text-white`} disabled={value >= max} onClick={() => onChange(value + 1)} aria-label="Tăng">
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
      <span className={`relative h-6 w-11 rounded-full transition ${checked ? "bg-green-500" : "bg-gray-300"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}
