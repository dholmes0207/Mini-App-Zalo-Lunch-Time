import { useState } from "react";
import { Button, Header, Icon, Page, useNavigate } from "zmp-ui";

import { AnnounceCard } from "@/components/announce";
import { BotAdminCard } from "@/components/bot";
import { Card, Chevron, ErrorBox, inputCls, Loading, SectionTitle, StatusBadge, useLoad } from "@/components/ui";
import { get } from "@/lib/api";
import { longDate, vnToday } from "@/lib/format";
import type { Round } from "@/lib/types";

function LinkRow({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center justify-between rounded-2.5xl bg-white p-3 shadow-card transition active:scale-[0.98]">
      <span className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
          <Icon icon={icon as never} />
        </span>
        <span className="font-semibold">{label}</span>
      </span>
      <Chevron className="text-ink-faint" />
    </button>
  );
}

export default function AdminHome() {
  const navigate = useNavigate();
  const today = vnToday();
  const [otherDate, setOtherDate] = useState("");
  const { data: rounds, error, loading, reload } = useLoad(() => get<Round[]>("/api/admin/rounds"));
  const todayRound = rounds?.find((r) => r.date === today);

  return (
    <Page className="has-header bg-cream pb-24">
      <Header title="Quản lý" showBackIcon={false} />
      <div className="space-y-4 p-4">
        {loading && !rounds && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}

        {rounds && (
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Hôm nay · {longDate(today)}</span>
              {todayRound && <StatusBadge status={todayRound.status} />}
            </div>
            {todayRound ? (
              <>
                <p className="text-sm text-ink-soft">
                  {todayRound.restaurantIds.length} quán · nhận đơn {todayRound.times.openTime}–{todayRound.times.softCloseTime} (khoá{" "}
                  {todayRound.times.hardCloseTime})
                </p>
                {todayRound.status === "locked" && todayRound.sentRestaurantIds.length < todayRound.restaurantIds.length && (
                  <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                    ⏰ Đã khoá đơn – hãy gửi đơn cho quán ({todayRound.sentRestaurantIds.length}/{todayRound.restaurantIds.length} quán đã gửi)
                  </div>
                )}
                <div className="flex gap-2">
                  <Button size="small" fullWidth onClick={() => navigate(`/admin/summary/${todayRound.id}`)}>
                    Tổng hợp đơn
                  </Button>
                  <Button size="small" fullWidth onClick={() => navigate(`/admin/vouchers/${todayRound.id}`)}>
                    Voucher
                  </Button>
                  <Button size="small" variant="secondary" fullWidth onClick={() => navigate(`/admin/round/${today}`)}>
                    Sửa đợt
                  </Button>
                </div>
              </>
            ) : (
              <Button size="small" fullWidth onClick={() => navigate(`/admin/round/${today}`)}>
                Tạo đợt hôm nay
              </Button>
            )}
          </Card>
        )}

        {todayRound && todayRound.status !== "finalized" && <AnnounceCard round={todayRound} />}

        <Card className="space-y-2">
          <p className="text-sm font-medium">Tạo / sửa đợt ngày khác</p>
          <div className="flex gap-2">
            <input type="date" className={inputCls} value={otherDate} onChange={(e) => setOtherDate(e.target.value)} />
            <Button size="small" disabled={!otherDate} onClick={() => navigate(`/admin/round/${otherDate}`)}>
              Mở
            </Button>
          </div>
        </Card>

        <div className="space-y-2">
          <LinkRow icon="zi-list-1" label="Quán & thực đơn" onClick={() => navigate("/admin/restaurants")} />
          <LinkRow icon="zi-group" label="Thành viên" onClick={() => navigate("/admin/users")} />
        </div>

        <BotAdminCard />

        {rounds && rounds.length > 0 && (
          <section className="space-y-2">
            <SectionTitle>Các đợt gần đây</SectionTitle>
            {rounds.map((r) => (
              <button
                key={r.id}
                onClick={() => navigate(`/admin/vouchers/${r.id}`)}
                className="flex w-full items-center justify-between rounded-2xl bg-white p-3 text-left text-sm font-medium shadow-card"
              >
                <span>{longDate(r.date)}</span>
                <StatusBadge status={r.status} />
              </button>
            ))}
          </section>
        )}
      </div>
    </Page>
  );
}
