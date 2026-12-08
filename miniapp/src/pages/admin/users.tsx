import { Avatar, Button, Header, Page, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { Card, ErrorBox, Loading, Toggle, useLoad } from "@/components/ui";
import { get, patch, post } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Me } from "@/lib/types";

export default function UsersPage() {
  const { me } = useSession();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const { data, error, loading, reload } = useLoad(() => get<Me[]>("/api/admin/users"));

  const members = data?.filter((u) => u.role !== "admin" && u.status === "active") ?? [];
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

  const update = async (u: Me, body: Partial<Pick<Me, "role" | "status">> & { aiOcr?: boolean }) => {
    try {
      await patch(`/api/admin/users/${u.id}`, body);
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Page className="has-header bg-gray-50 pb-10">
      <Header title="Thành viên" />
      {confirmDialog}
      <div className="space-y-4 p-4">
        <div className="rounded-xl bg-blue-50 p-3 text-xs text-blue-800">
          Mời người mới: console Zalo Mini App → Quản lý → Phân quyền thành viên → Người dùng thử nghiệm → Tạo link mời (hạn 30 phút), dán vào nhóm
          Zalo. Người được mời mở app lần đầu sẽ tự xuất hiện ở đây.
        </div>
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <Card className="space-y-2">
            <p className="font-medium">Đọc ảnh bằng AI</p>
            <p className="text-xs text-gray-500">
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
            <p className="mb-2 text-sm text-gray-500">{data.length} thành viên</p>
            <ul className="divide-y">
              {data.map((u) => (
                <li key={u.id} className="flex items-center gap-3 py-3">
                  <Avatar size={40} src={u.avatarUrl ?? undefined}>
                    {u.name[0]}
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className={`truncate font-medium ${u.status === "blocked" ? "text-gray-400 line-through" : ""}`}>{u.name}</p>
                    <p className="text-xs text-gray-500">
                      {u.role === "admin" ? "Admin" : "Thành viên"}
                      {u.status === "blocked" && " · đã khoá"}
                      {u.id === me?.id && " · bạn"}
                    </p>
                    {u.role === "admin" ? (
                      <p className="mt-1 text-xs text-gray-500">AI: luôn được</p>
                    ) : (
                      <div className="mt-1">
                        <Toggle checked={u.aiOcrGranted} onChange={(v) => update(u, { aiOcr: v })} label="Đọc ảnh bằng AI" disabled={u.status === "blocked"} />
                      </div>
                    )}
                  </div>
                  {u.id !== me?.id && (
                    <div className="flex flex-col gap-1">
                      <Button size="small" variant="secondary" onClick={() => update(u, { role: u.role === "admin" ? "user" : "admin" })}>
                        {u.role === "admin" ? "Gỡ admin" : "Cấp admin"}
                      </Button>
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
