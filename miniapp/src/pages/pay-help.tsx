import { Header, Icon, Page, useNavigate, useParams } from "zmp-ui";

import { PayChip } from "@/components/payments";
import { Card, Empty, ErrorBox, Loading, useLoad } from "@/components/ui";
import { get } from "@/lib/api";
import type { PayableOrder } from "@/lib/types";

/** Pick whose order to send a voucher for ("gửi hộ"). */
export default function PayHelpPage() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => get<PayableOrder[]>(`/api/rounds/${roundId}/payable-orders`), [roundId]);
  const groups = new Map<string, PayableOrder[]>();
  for (const o of (data ?? []).filter((x) => !x.closed)) groups.set(o.restaurantName, [...(groups.get(o.restaurantName) ?? []), o]);

  return (
    <Page className="has-header bg-gray-50 pb-10">
      <Header title="Gửi voucher hộ" />
      <div className="space-y-4 p-4">
        <p className="text-sm text-gray-600">Chọn người bạn muốn gửi voucher hộ. Voucher phải dùng đúng quán của đơn đó.</p>
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data?.length === 0 && <Empty>Chưa có đơn nào.</Empty>}
        {[...groups.entries()].map(([name, orders]) => (
          <Card key={name}>
            <p className="mb-1 font-semibold">{name}</p>
            <ul className="divide-y">
              {orders.map((o) => (
                <li key={o.orderId}>
                  <button className="flex w-full items-center justify-between py-3 text-left" onClick={() => navigate(`/pay/${o.orderId}`)}>
                    <span className="text-sm">{o.userName}</span>
                    <span className="flex items-center gap-2">
                      <PayChip status={o.status} diff={o.status === "none" ? -o.total : o.diff} />
                      <Icon icon="zi-chevron-right" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </Page>
  );
}
