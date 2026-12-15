import { useState } from "react";
import { Avatar, Button, Header, Page, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { Card, ErrorBox, Loading, Toggle, useLoad } from "@/components/ui";
import { get, patch, post, put } from "@/lib/api";
import { copyText } from "@/lib/format";
import { APP_NAME } from "@/lib/legal";
import { useSession } from "@/lib/session";
import type { Me, Restaurant } from "@/lib/types";
import { useShareText } from "@/components/share";

/** Team code new people enter on the join screen (the app's login for an internal app). */
function JoinCodeCard({ pending, onChanged }: { pending: number; onChanged: () => void }) {
  const { openSnackbar } = useSnackbar();
  const share = useShareText();
  const { data, reload } = useLoad(() => get<{ code: string | null }>("/api/admin/join-code"));
  const [custom, setCustom] = useState("");
  const set = async (code: string | null) => {
    try {
      await post("/api/admin/join-code", { code });
      setCustom("");
      reload();
      onChanged();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };
  const code = data?.code;
  const invite = `Mã vào nhóm đặt cơm trên app ${APP_NAME}: ${code}`;
  return (
    <Card className="space-y-2">
      <p className="font-medium">Mã nhóm (đăng nhập cho người mới)</p>
      <p className="text-xs text-ink-soft">
        Người mới mở app phải nhập mã này mới vào được. Không có mã thì họ chờ bạn bấm “Duyệt” bên dưới.
        {pending > 0 && <b className="text-amber-700"> Đang có {pending} người chờ duyệt.</b>}
      </p>
      {data &&
        (code ? (
          <>
            <p className="rounded-lg bg-cream py-2 text-center font-mono text-2xl tracking-widest">{code}</p>
            <div className="grid grid-cols-3 gap-2">
              <Button size="small" onClick={() => share(invite)}>
                Chia sẻ
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={async () => openSnackbar({ text: (await copyText(code)) ? "Đã copy mã" : "Không copy được", type: "success" })}
              >
                Copy
              </Button>
              <Button size="small" variant="secondary" onClick={() => set("random")}>
                Đổi mã
              </Button>
            </div>
            <button className="w-full text-center text-xs text-ink-soft underline" onClick={() => set(null)}>
              Tắt mã (chỉ vào được khi admin duyệt)
            </button>
          </>
        ) : (
          <Button size="small" fullWidth onClick={() => set("random")}>
            Tạo mã nhóm
          </Button>
        ))}
      {data && (
        <div className="flex gap-2">
          <input
            className="min-w-0 flex-1 rounded-lg border px-3 py-1.5 text-sm uppercase"
            placeholder="Hoặc tự đặt mã (4–20 ký tự)"
            value={custom}
            maxLength={20}
            onChange={(e) => setCustom(e.target.value)}
          />
          <Button size="small" variant="secondary" disabled={custom.trim().length < 4} onClick={() => set(custom)}>
            Lưu
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function UsersPage() {
  const { me } = useSession();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const { data, error, loading, reload } = useLoad(() => get<Me[]>("/api/admin/users"));
  const { data: restaurants } = useLoad(() => get<Restaurant[]>("/api/admin/restaurants"));
  const [scopeFor, setScopeFor] = useState<number | null>(null);
  const owner = !!me?.isOwner;
  const restaurantNames = (ids: number[]) =>
    ids.length ? ids.map((id) => restaurants?.find((r) => r.id === id)?.name ?? `#${id}`).join(", ") : "Tất cả quán";
  const saveScope = async (u: Me, ids: number[]) => {
    try {
      await put(`/api/admin/users/${u.id}/restaurants`, { restaurantIds: ids });
      openSnackbar({ text: ids.length ? `${u.name} quản lý: ${restaurantNames(ids)}` : `${u.name} quản lý tất cả quán`, type: "success" });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const members = data?.filter((u) => u.role !== "admin" && u.status === "active" && !u.pending) ?? [];
  const pending = data?.filter((u) => u.pending && u.status === "active").length ?? 0;
  const withAi = members.filter((u) => u.aiOcrGranted).length;

  const setAll = async (allowed: boolean) => {
    const ok = await confirm(
      allowed ? "Cho cả team dùng AI?" : "Tắt AI cho tất cả thành viên?",
      allowed
        ? "Mọi thành viên hiện có sẽ đọc ảnh voucher / chuyển khoản bằng AI (dùng key OpenAI của server). Người vào sau sẽ chưa được, bật riêng cho họ bên dưới."
        : "Thành viên sẽ chỉ đọc ảnh trên điện thoại. Admin vẫn dùng AI.",
    );
    if (!ok) return;
    try {
      const r = await post<{ changed: number }>("/api/admin/users/ai-ocr", { allowed });
      openSnackbar({ text: allowed ? `Đã bật AI cho ${r.changed} người` : "Đã tắt AI cho thành viên", type: "success" });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const update = async (u: Me, body: Partial<Pick<Me, "role" | "status">> & { aiOcr?: boolean; approve?: true }) => {
    try {
      await patch(`/api/admin/users/${u.id}`, body);
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Page className="has-header bg-cream pb-10">
      <Header title="Thành viên" />
      {confirmDialog}
      <div className="space-y-4 p-4">
        <div className="rounded-xl bg-blue-50 p-3 text-xs text-blue-800">
          Khi app còn ở bản thử nghiệm, người mới cần được mời làm người dùng thử trong console Zalo Mini App (Quản lý → Phân quyền thành viên).
          Mở app lần đầu là họ vào nhóm và xuất hiện ở đây.{" "}
          {owner
            ? "Bạn là chủ app: chỉ bạn cấp / gỡ admin và chọn quán cho từng admin (không chọn = quản lý tất cả quán)."
            : "Chỉ chủ app cấp / gỡ quyền admin."}
        </div>
        {/* the team code is only needed while people are waiting to join (join gate off = everyone gets in) */}
        {pending > 0 && <JoinCodeCard pending={pending} onChanged={reload} />}
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <Card className="space-y-2">
            <p className="font-medium">Đọc ảnh bằng AI</p>
            <p className="text-xs text-ink-soft">
              Admin luôn dùng được. Thành viên chỉ dùng AI khi được bật; người chưa bật vẫn đọc ảnh trên điện thoại (chậm hơn, đôi khi phải nhập tay).
            </p>
            <p className="text-sm">
              Đang bật cho <b>{withAi}</b>/{members.length} thành viên
            </p>
            <div className="flex gap-2">
              <Button size="small" disabled={withAi === members.length} onClick={() => setAll(true)}>
                Cho cả team dùng AI
              </Button>
              <Button size="small" variant="secondary" disabled={withAi === 0} onClick={() => setAll(false)}>
                Tắt tất cả
              </Button>
            </div>
          </Card>
        )}
        {data && (
          <Card>
            <p className="mb-2 text-sm text-ink-soft">{data.length} thành viên</p>
            <ul className="divide-y">
              {data.map((u) => (
                <li key={u.id} className="flex items-center gap-3 py-3">
                  <Avatar size={40} src={u.avatarUrl ?? undefined}>
                    {u.name[0]}
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className={`truncate font-medium ${u.status === "blocked" ? "text-ink-faint line-through" : ""}`}>{u.name}</p>
                    <p className="text-xs text-ink-soft">
                      {u.isOwner ? "Chủ app" : u.role === "admin" ? "Admin" : "Thành viên"}
                      {u.status === "blocked" && " · đã khoá"}
                      {u.pending && <b className="text-amber-700"> · chờ vào nhóm</b>}
                      {u.id === me?.id && " · bạn"}
                    </p>
                    {u.pending ? (
                      <Button className="mt-1" size="small" onClick={() => update(u, { approve: true })}>
                        Duyệt vào nhóm
                      </Button>
                    ) : u.role === "admin" ? (
                      <>
                        {!u.isOwner && (
                          <p className="mt-1 text-xs">
                            Quản lý: <b>{restaurantNames(u.adminRestaurantIds)}</b>
                            {owner && (
                              <button className="ml-2 font-semibold text-brand-600 underline" onClick={() => setScopeFor(scopeFor === u.id ? null : u.id)}>
                                {scopeFor === u.id ? "Đóng" : "Chọn quán"}
                              </button>
                            )}
                          </p>
                        )}
                        {scopeFor === u.id && restaurants && (
                          <div className="mt-2 space-y-1.5 rounded-xl bg-cream p-2">
                            <p className="text-xs text-ink-soft">Bỏ chọn hết = quản lý tất cả quán.</p>
                            <div className="flex flex-wrap gap-1.5">
                              {restaurants.map((r) => {
                                const on = u.adminRestaurantIds.includes(r.id);
                                return (
                                  <button
                                    key={r.id}
                                    onClick={() => saveScope(u, on ? u.adminRestaurantIds.filter((x) => x !== r.id) : [...u.adminRestaurantIds, r.id])}
                                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? "border-brand-500 bg-brand-50 text-brand-600" : "border-gray-300 bg-white text-ink-soft"}`}
                                  >
                                    {on ? "✓ " : ""}
                                    {r.name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="mt-1">
                        <Toggle checked={u.aiOcrGranted} onChange={(v) => update(u, { aiOcr: v })} label="Đọc ảnh bằng AI" disabled={u.status === "blocked"} />
                      </div>
                    )}
                  </div>
                  {u.id !== me?.id && !u.isOwner && (owner || u.role !== "admin") && (
                    <div className="flex flex-col gap-1">
                      {/* only the owner grants or removes admin rights */}
                      {owner && (
                        <Button size="small" variant="secondary" onClick={() => update(u, { role: u.role === "admin" ? "user" : "admin" })}>
                          {u.role === "admin" ? "Gỡ admin" : "Cấp admin"}
                        </Button>
                      )}
                      <Button
                        size="small"
                        variant="tertiary"
                        type={u.status === "active" ? "danger" : "neutral"}
                        onClick={() => update(u, { status: u.status === "active" ? "blocked" : "active" })}
                      >
                        {u.status === "active" ? "Khoá" : "Mở khoá"}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </Page>
  );
}
