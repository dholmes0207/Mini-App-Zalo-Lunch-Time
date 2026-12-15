import { useState } from "react";
import { Button, Header, Icon, Page, useNavigate, useSnackbar } from "zmp-ui";

import { Card, Empty, ErrorBox, inputCls, Loading, useLoad } from "@/components/ui";
import { get, post } from "@/lib/api";
import seed from "@/data/menu-seed.json";
import type { Restaurant } from "@/lib/types";
import { isFullAdmin, useSession } from "@/lib/session";

export default function RestaurantsPage() {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const { data, error, loading, reload } = useLoad(() => get<Restaurant[]>("/api/admin/restaurants"));
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const seedItems = seed.restaurants.reduce((n, r) => n + r.menu.length, 0);
  const importSeed = async () => {
    setSaving(true);
    try {
      const r = await post<{ restaurantsCreated: number; itemsCreated: number }>("/api/admin/import-menu", seed);
      openSnackbar({ text: `Đã nạp ${r.restaurantsCreated} quán mới, ${r.itemsCreated} món mới`, type: "success" });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const add = async () => {
    setSaving(true);
    try {
      const r = await post<Restaurant>("/api/admin/restaurants", { name: name.trim() });
      setName("");
      navigate(`/admin/restaurants/${r.id}`);
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  // admins limited to some restaurants only see and edit those
  const fullAdmin = isFullAdmin(useSession().me);

  return (
    <Page className="has-header bg-cream pb-10">
      <Header title="Quán & thực đơn" />
      <div className="space-y-4 p-4">
        {fullAdmin && (
          <>
        <Card className="space-y-2">
          <p className="text-sm font-medium">Thêm quán mới</p>
          <div className="flex gap-2">
            <input className={inputCls} placeholder="Tên quán" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            <Button size="small" disabled={!name.trim() || saving} onClick={add}>
              Thêm
            </Button>
          </div>
        </Card>

        <Card className="space-y-2">
          <p className="text-sm text-ink-soft">
            Thực đơn đã lưu: {seed.restaurants.map((r) => r.name).join(", ")} ({seedItems} món). Nạp lại không tạo trùng, không xoá gì.
          </p>
          <Button size="small" variant="secondary" fullWidth disabled={saving} onClick={importSeed}>
            Nạp thực đơn đã lưu
          </Button>
        </Card>
          </>
        )}

        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data?.length === 0 && <Empty>Chưa có quán nào.</Empty>}
        {data?.map((r) => (
          <button
            key={r.id}
            onClick={() => navigate(`/admin/restaurants/${r.id}`)}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-card"
          >
            <span>
              <span className={`block font-semibold ${r.isActive ? "" : "text-ink-faint line-through"}`}>{r.name}</span>
              <span className="text-xs text-ink-soft">
                {r.menu.filter((m) => m.isActive).length}/{r.menu.length} món đang bán{!r.isActive && " · đang ẩn"}
              </span>
            </span>
            <Icon icon="zi-chevron-right" />
          </button>
        ))}
      </div>
    </Page>
  );
}
