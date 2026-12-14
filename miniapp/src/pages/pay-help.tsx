import { Header, Icon, Page, useNavigate, useParams } from "zmp-ui";

import { PayChip } from "@/components/payments";
import { Card, Empty, ErrorBox, Loading, useLoad } from "@/components/ui";
import { get } from "@/lib/api";
import { vnd } from "@/lib/format";
import type { RoundPool } from "@/lib/types";

/** Pick a restaurant to send vouchers for ("nộp hộ"): vouchers are pooled per restaurant. */
export default function PayHelpPage() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => get<RoundPool[]>(`/api/rounds/${roundId}/pools`), [roundId]);
  const open = (data ?? []).filter((p) => !p.closed);
  // most short first
  open.sort((a, b) => a.diff - b.diff);

  return (
    <Page className="has-header bg-cream pb-10">
      <Header title="Nộp voucher hộ" />
      <div className="space-y-4 p-4">
        <p className="text-sm text-ink-soft">
          Voucher gom chung theo quán: chỉ cần tổng của quán đủ tiền. Chọn quán còn thiếu để nộp hộ, voucher phải dùng đúng quán đó.
        </p>
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && open.length === 0 && <Empty>Không còn quán nào nhận voucher.</Empty>}
        {open.length > 0 && (
          <Card>
            <ul className="divide-y">
              {open.map((p) => (
                <li key={p.restaurantId}>
                  <button
                    className="flex w-full items-center justify-between gap-2 py-3 text-left"
                    onClick={() => navigate(`/pay/${roundId}/${p.restaurantId}`)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{p.restaurantName}</span>
                      <span className="text-xs text-ink-soft">
                        {p.orderCount} đơn · {vnd(p.total)} · đã gửi {vnd(p.paid)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <PayChip status={p.status} diff={p.status === "none" ? -p.total : p.diff} />
                      <Icon icon="zi-chevron-right" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </Page>
  );
}
