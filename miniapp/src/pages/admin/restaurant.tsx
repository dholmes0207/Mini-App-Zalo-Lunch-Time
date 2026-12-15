import { useEffect, useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { ImagePickButtons, ImageViewer } from "@/components/images";
import { Card, ErrorBox, Field, inputCls, Loading, Toggle, useLoad } from "@/components/ui";
import { del, fileUrl, get, patch, post, postForm } from "@/lib/api";
import { loadImage, toJpeg } from "@/lib/image";
import { parsePrice, vnd } from "@/lib/format";
import type { MenuItem, Restaurant } from "@/lib/types";

async function uploadImage(path: string, blob: Blob, maxSide: number, quality: number) {
  const img = await loadImage(blob);
  const f = new FormData();
  f.append("image", await toJpeg(img, maxSide, quality), "image.jpg");
  await postForm(path, f);
}

/** Upload / replace / remove one of the restaurant's QR codes. */
function QrSlot({ restaurantId, kind, title, hint, url, onChanged }: {
  restaurantId: number;
  kind: "voucher_qr" | "pay_qr";
  title: string;
  hint: string;
  url: string | null;
  onChanged: () => void;
}) {
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(false);
  const path = `/api/admin/restaurants/${restaurantId}/images/${kind}`;
  const upload = async (blob: Blob) => {
    setBusy(true);
    try {
      await uploadImage(path, blob, 1200, 0.92);
      openSnackbar({ text: "Đã lưu ảnh QR", type: "success" });
      onChanged();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await confirm(`Xoá ${title.toLowerCase()}?`))) return;
    try {
      await del(path);
      onChanged();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };
  return (
    <div className="space-y-2 border-t pt-3 first:border-t-0 first:pt-0">
      {confirmDialog}
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-ink-soft">{hint}</p>
      {url && (
        <div className="flex items-end gap-3">
          <img src={fileUrl(url)} alt={title} className="h-28 w-28 rounded-lg object-contain ring-1 ring-black/10" onClick={() => setZoom(true)} />
          <button className="text-sm text-red-600 underline" onClick={remove}>
            Xoá ảnh
          </button>
        </div>
      )}
      <ImagePickButtons size="small" label={url ? "Đổi ảnh" : "Tải ảnh QR"} onBlob={upload} busy={busy} />
      {zoom && url && <ImageViewer src={fileUrl(url)} onClose={() => setZoom(false)} />}
    </div>
  );
}


function MenuRow({ item, onChanged }: { item: MenuItem; onChanged: () => void }) {
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(String(item.price));
  const [photoBusy, setPhotoBusy] = useState(false);

  const call = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const save = () => {
    const p = parsePrice(price);
    if (p === null || !name.trim()) return openSnackbar({ text: "Tên hoặc giá không hợp lệ", type: "error" });
    call(() => patch(`/api/admin/menu-items/${item.id}`, { name: name.trim(), price: p })).then(() => setEditing(false));
  };

  const setPhoto = async (blob: Blob) => {
    setPhotoBusy(true);
    await call(() => uploadImage(`/api/admin/menu-items/${item.id}/image`, blob, 480, 0.85));
    setPhotoBusy(false);
  };

  if (editing) {
    return (
      <li className="space-y-2 py-3">
        <div className="flex items-center gap-3">
          {item.imageUrl && <img src={fileUrl(item.imageUrl)} alt="" className="h-16 w-16 rounded-lg object-cover" />}
          <div className="space-y-1">
            <ImagePickButtons size="small" label={item.imageUrl ? "Đổi ảnh món" : "Thêm ảnh món"} onBlob={setPhoto} busy={photoBusy} />
            {item.imageUrl && (
              <button className="text-xs text-red-600 underline" onClick={() => call(() => del(`/api/admin/menu-items/${item.id}/image`))}>
                Xoá ảnh món
              </button>
            )}
          </div>
        </div>
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        <input className={inputCls} value={price} inputMode="numeric" onChange={(e) => setPrice(e.target.value)} />
        <div className="flex gap-2">
          <Button size="small" onClick={save}>
            Lưu
          </Button>
          <Button size="small" variant="tertiary" onClick={() => setEditing(false)}>
            Huỷ
          </Button>
          <Button
            size="small"
            variant="tertiary"
            type="danger"
            onClick={async () => (await confirm(`Xoá món "${item.name}"?`, "Đơn cũ vẫn giữ tên và giá món.")) && call(() => del(`/api/admin/menu-items/${item.id}`))}
          >
            Xoá
          </Button>
        </div>
        {confirmDialog}
      </li>
    );
  }
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <button className="flex min-w-0 items-center gap-3 text-left" onClick={() => setEditing(true)}>
        {item.imageUrl && <img src={fileUrl(item.imageUrl)} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
        <span className="min-w-0">
        <p className={`font-medium ${item.isActive ? "" : "text-ink-faint line-through"}`}>{item.name}</p>
        <p className="text-sm text-ink-soft">{vnd(item.price)}</p>
        </span>
      </button>
      <Toggle checked={item.isActive} onChange={(v) => call(() => patch(`/api/admin/menu-items/${item.id}`, { isActive: v }))} />
    </li>
  );
}

export default function RestaurantPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const { data, error, loading, reload } = useLoad(async () => {
    const all = await get<Restaurant[]>("/api/admin/restaurants");
    const r = all.find((x) => x.id === Number(id));
    if (!r) throw new Error("Không tìm thấy quán");
    return r;
  }, [id]);

  const [form, setForm] = useState({ name: "", voucherName: "", contact: "", note: "" });
  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("");

  useEffect(() => {
    if (data) setForm({ name: data.name, voucherName: data.voucherName ?? "", contact: data.contact ?? "", note: data.note ?? "" });
  }, [data]);

  const saveInfo = async (extra: Partial<{ isActive: boolean; autoInclude: boolean }> = {}) => {
    try {
      await patch(`/api/admin/restaurants/${id}`, {
        name: form.name.trim(),
        voucherName: form.voucherName.trim() || null,
        contact: form.contact.trim() || null,
        note: form.note.trim() || null,
        ...extra,
      });
      openSnackbar({ text: "Đã lưu", type: "success" });
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const addItem = async () => {
    const price = parsePrice(newPrice);
    if (!newName.trim() || price === null) return openSnackbar({ text: "Nhập tên món và giá (vd 45000 hoặc 45k)", type: "error" });
    try {
      await post(`/api/admin/restaurants/${id}/menu-items`, { name: newName.trim(), price });
      setNewName("");
      setNewPrice("");
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  return (
    <Page className="has-header bg-cream pb-10">
      <Header title={data?.name ?? "Quán"} />
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium">Thông tin quán</span>
                <Toggle checked={data.isActive} onChange={(v) => saveInfo({ isActive: v })} label={data.isActive ? "Đang mở" : "Đang ẩn"} />
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-cream px-3 py-2">
                <span className="text-sm">
                  <b className="block">Tự có trong đợt hằng ngày</b>
                  <span className="text-xs text-ink-soft">Đợt tự mở mỗi sáng sẽ có sẵn quán này</span>
                </span>
                <Toggle checked={data.autoInclude} disabled={!data.isActive} onChange={(v) => saveInfo({ autoInclude: v })} />
              </div>
              <Field label="Tên quán">
                <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="Tên in trên voucher" hint='Ví dụ "Là cuốn - Vincom Mega Mall Ocean Park" – dùng để tự đối chiếu ảnh voucher.'>
                <input className={inputCls} value={form.voucherName} onChange={(e) => setForm({ ...form, voucherName: e.target.value })} />
              </Field>
              <Field label="Liên hệ (SĐT Zalo của quán)" hint="Có SĐT thì Tổng hợp đơn có nút gửi nhanh danh sách cho quán qua Zalo.">
                <input className={inputCls} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
              </Field>
              <Field label="Ghi chú">
                <textarea className={inputCls} rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </Field>
              <Button fullWidth disabled={!form.name.trim()} onClick={() => saveInfo()}>
                Lưu thông tin
              </Button>
            </Card>

            <Card className="space-y-3">
              <p className="font-medium">Mã QR của quán</p>
              <QrSlot
                restaurantId={data.id}
                kind="voucher_qr"
                title="QR áp voucher"
                hint="Mã QR mọi người quét bằng app voucher để áp voucher cho quán này."
                url={data.voucherQrUrl}
                onChanged={reload}
              />
              <QrSlot
                restaurantId={data.id}
                kind="pay_qr"
                title="QR chuyển khoản"
                hint="QR ngân hàng của quán, dùng khi không có voucher hoặc thiếu tiền."
                url={data.payQrUrl}
                onChanged={reload}
              />
            </Card>

            <Card>
              <p className="font-medium">Thực đơn ({data.menu.length})</p>
              <Button size="small" variant="secondary" fullWidth className="my-2" onClick={() => navigate(`/admin/restaurants/${data.id}/menu-photo`)}>
                📷 Tạo / cập nhật thực đơn từ ảnh menu
              </Button>
              <p className="text-xs text-ink-soft">Chạm vào món để sửa. Gạt công tắc để ẩn/hiện món.</p>
              <ul className="divide-y">
                {data.menu.map((m) => (
                  <MenuRow key={m.id} item={m} onChanged={reload} />
                ))}
              </ul>
              <div className="mt-3 space-y-2 border-t pt-3">
                <p className="text-sm font-medium">Thêm món</p>
                <input className={inputCls} placeholder="Tên món" value={newName} onChange={(e) => setNewName(e.target.value)} />
                <div className="flex gap-2">
                  <input className={inputCls} placeholder="Giá (vd 45000 hoặc 45k)" inputMode="numeric" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} />
                  <Button size="small" onClick={addItem}>
                    Thêm
                  </Button>
                </div>
              </div>
            </Card>
          </>
        )}
      </div>
    </Page>
  );
}
