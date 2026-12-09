import { useState } from "react";
import { Modal } from "zmp-ui";
import { fileUrl } from "@/lib/api";
import { FLAG_LABEL, PAY_COLOR, payText, vnd } from "@/lib/format";
import type { Payment, PayStatus } from "@/lib/types";

export function PayChip({ status, diff }: { status: PayStatus; diff: number }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PAY_COLOR[status]}`}>{payText({ status, diff })}</span>;
}

export function paymentLabel(p: Payment) {
  if (p.type === "transfer") return `Chuyển khoản ${vnd(p.amount)}`;
  const uses = (p.usesCount ?? 1) > 1 ? ` × ${p.usesCount}` : "";
  return `Voucher ${vnd(p.denomination ?? 0)}${uses}`;
}

/** List of voucher / transfer screenshots with thumbnail, flags and optional actions. */
export function PaymentList({
  payments,
  onDelete,
  onEdit,
  canDelete,
}: {
  payments: Payment[];
  onDelete?: (p: Payment) => void;
  onEdit?: (p: Payment) => void;
  canDelete?: (p: Payment) => boolean;
}) {
  const [zoom, setZoom] = useState<string | null>(null);
  if (!payments.length) return <p className="text-sm text-ink-soft">Chưa có ảnh nào.</p>;
  return (
    <>
      <ul className="divide-y">
        {payments.map((p) => (
          <li key={p.id} className="flex gap-3 py-3">
            {p.imageUrl ? (
              <button className="shrink-0" onClick={() => setZoom(fileUrl(p.imageUrl!))}>
                <img src={fileUrl(p.imageUrl)} alt="" className="h-16 w-12 rounded-lg object-cover ring-1 ring-black/10" />
              </button>
            ) : (
              <div className="flex h-16 w-12 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-center text-[10px] text-ink-faint">
                Ảnh đã xoá
              </div>
            )}
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">
                {paymentLabel(p)} <span className="text-ink-soft">= {vnd(p.amount)}</span>
              </p>
              {p.voucherCode && <p className="font-mono text-xs text-ink-soft">{p.voucherCode}</p>}
              <p className="text-xs text-ink-soft">
                {p.submittedByName}
                {p.ocrUsedAt && ` · dùng ${p.ocrUsedAt}`}
                {p.isLate && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800">muộn</span>}
              </p>
              {p.flags.map((f) => (
                <p key={f} className="text-xs text-amber-700">
                  ⚠️ {FLAG_LABEL[f]}
                </p>
              ))}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
              {onEdit && (
                <button className="font-medium text-brand-500" onClick={() => onEdit(p)}>
                  Sửa
                </button>
              )}
              {onDelete && (!canDelete || canDelete(p)) && (
                <button className="text-red-600" onClick={() => onDelete(p)}>
                  Xoá
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Modal visible={!!zoom} onClose={() => setZoom(null)} actions={[{ text: "Đóng", close: true, onClick: () => setZoom(null) }]}>
        {zoom && <img src={zoom} alt="" className="max-h-[70vh] w-full object-contain" />}
      </Modal>
    </>
  );
}
