import { useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { BoxEditor, CropThumb } from "@/components/box-editor";
import { ImagePickButtons } from "@/components/images";
import { Card, ErrorBox, inputCls, Loading, Toggle, useLoad } from "@/components/ui";
import { ApiError, get, post, postForm } from "@/lib/api";
import { parsePrice, vnd } from "@/lib/format";
import { cropToJpeg, loadImage, toJpeg } from "@/lib/image";
import type { MenuDish, PhotoBox, Restaurant } from "@/lib/types";

type MenuPage = { img: HTMLImageElement; src: string };
type Row = { key: number; page: number; include: boolean; name: string; price: string; description: string | null; box: PhotoBox | null };

const DEFAULT_BOX: PhotoBox = { x: 300, y: 350, w: 400, h: 300 };
let nextKey = 1;

/**
 * Admin: build a restaurant's menu from photos of its printed menu.
 * AI reads dish names, prices and where each dish photo is; the admin fixes anything wrong,
 * adjusts the photo boxes, then saves. Dish photos are cropped on the phone from the original photo.
 */
export default function MenuPhotoPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const { data: restaurant, error, loading, reload } = useLoad(async () => {
    const r = (await get<Restaurant[]>("/api/admin/restaurants")).find((x) => x.id === Number(id));
    if (!r) throw new Error("Không tìm thấy quán");
    return r;
  }, [id]);

  const [pages, setPages] = useState<MenuPage[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [hideMissing, setHideMissing] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);

  const existing = new Set(restaurant?.menu.map((m) => m.name.trim().toLowerCase()) ?? []);
  const setRow = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const readMenu = async (blob: Blob) => {
    setReadError(null);
    setBusy("Đang chuẩn bị ảnh…");
    try {
      const img = await loadImage(blob);
      const pageIndex = pages.length;
      setPages((ps) => [...ps, { img, src: img.src }]);
      const f = new FormData();
      f.append("image", await toJpeg(img, 2048, 0.85), "menu.jpg");
      setBusy("AI đang đọc menu… (thường 15–60 giây)");
      const res = await postForm<{ fields: { items: MenuDish[] }; ms: number }>("/api/admin/menu-ocr", f);
      const found = res.fields.items;
      if (!found.length) setReadError("AI không thấy món nào trong ảnh này. Thử ảnh rõ hơn, chụp thẳng và đủ sáng.");
      setRows((rs) => [
        ...rs,
        ...found.map((d) => ({
          key: nextKey++,
          page: pageIndex,
          include: true,
          name: d.name,
          price: d.price == null ? "" : String(d.price),
          description: d.description,
          box: d.photo,
        })),
      ]);
      if (found.length) openSnackbar({ text: `Đọc được ${found.length} món (${Math.round(res.ms / 1000)} giây)`, type: "success" });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setReadError(
        code === "ocr_disabled"
          ? "Chưa bật đọc ảnh bằng AI trên server (thiếu OPENAI_API_KEY)."
          : code === "ocr_failed"
            ? "AI không đọc được ảnh này, thử lại hoặc chụp lại ảnh rõ hơn."
            : (e as Error).message,
      );
    } finally {
      setBusy(null);
    }
  };

  const included = rows.filter((r) => r.include);

  const save = async () => {
    const bad = included.find((r) => !r.name.trim() || parsePrice(r.price) === null);
    if (bad) return openSnackbar({ text: `Món "${bad.name || "(chưa có tên)"}" chưa có tên hoặc giá hợp lệ`, type: "error", duration: 4000 });
    if (!included.length) return openSnackbar({ text: "Chưa chọn món nào để lưu", type: "error" });
    setBusy("Đang lưu thực đơn…");
    try {
      const { ids, created, updated, hidden } = await post<{ ids: number[]; created: number; updated: number; hidden: number }>(
        `/api/admin/restaurants/${id}/menu-from-photo`,
        {
          items: included.map((r) => ({ name: r.name.trim(), price: parsePrice(r.price)!, description: r.description })),
          hideMissing,
        },
      );
      const withPhoto = included.map((r, i) => ({ r, id: ids[i] })).filter((x) => x.r.box);
      let failed = 0;
      for (let i = 0; i < withPhoto.length; i++) {
        setBusy(`Đang lưu ảnh món ${i + 1}/${withPhoto.length}…`);
        const { r, id: itemId } = withPhoto[i];
        try {
          const f = new FormData();
          f.append("image", await cropToJpeg(pages[r.page].img, r.box!, 480), "dish.jpg");
          await postForm(`/api/admin/menu-items/${itemId}/image`, f);
        } catch {
          failed++;
        }
      }
      openSnackbar({
        text:
          `Đã lưu: ${created} món mới, ${updated} món cập nhật` +
          (hidden ? `, ẩn ${hidden} món cũ` : "") +
          (failed ? `. ${failed} ảnh món lỗi, thêm lại trong trang quán.` : ""),
        type: failed ? "warning" : "success",
        duration: 5000,
      });
      navigate(-1);
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 5000 });
    } finally {
      setBusy(null);
    }
  };

  const editRow = rows.find((r) => r.key === editing);

  return (
    <Page className="has-header bg-gray-50 pb-40">
      <Header title="Thực đơn từ ảnh" />
      <div className="space-y-4 p-4">
        {loading && !restaurant && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {restaurant && (
          <>
            <Card className="space-y-3">
              <p className="font-semibold">{restaurant.name}</p>
              <p className="text-sm text-gray-600">
                Chụp hoặc chọn ảnh menu của quán. AI sẽ đọc tên món, giá và vị trí ảnh từng món. Menu nhiều trang thì thêm từng ảnh một.
              </p>
              <ImagePickButtons label={pages.length ? "+ Thêm ảnh trang tiếp" : "Chọn / chụp ảnh menu"} onBlob={readMenu} busy={!!busy} />
              {busy && <p className="text-sm text-gray-600">{busy}</p>}
              {readError && <p className="text-sm text-red-600">{readError}</p>}
              {pages.length > 0 && (
                <div className="flex gap-2 overflow-x-auto">
                  {pages.map((p, i) => (
                    <img key={i} src={p.src} alt="" className="h-20 rounded-lg object-cover ring-1 ring-black/10" />
                  ))}
                </div>
              )}
            </Card>

            {rows.length > 0 && (
              <p className="px-1 text-xs text-gray-500">
                Kiểm tra tên & giá, bỏ chọn món không cần. Chạm ảnh để chỉnh khung cắt. Món trùng tên với món đang có sẽ được cập nhật giá.
              </p>
            )}

            {rows.map((r) => {
              const page = pages[r.page];
              const isUpdate = existing.has(r.name.trim().toLowerCase());
              const price = parsePrice(r.price);
              return (
                <Card key={r.key} className={`space-y-2 ${r.include ? "" : "opacity-50"}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-gray-500">
                      Trang {r.page + 1} · {isUpdate ? "cập nhật món đang có" : "món mới"}
                    </span>
                    <Toggle checked={r.include} onChange={(v) => setRow(r.key, { include: v })} />
                  </div>
                  <div className="flex gap-3">
                    <button className="flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-500" onClick={() => setEditing(r.key)}>
                      {r.box && page ? <CropThumb img={page.img} box={r.box} /> : "+ Ảnh món"}
                    </button>
                    <div className="min-w-0 flex-1 space-y-2">
                      <input className={inputCls} value={r.name} placeholder="Tên món" onChange={(e) => setRow(r.key, { name: e.target.value })} />
                      <input
                        className={`${inputCls} ${r.include && price === null ? "border-red-400" : ""}`}
                        value={r.price}
                        inputMode="numeric"
                        placeholder="Giá (vd 45000 hoặc 45k)"
                        onChange={(e) => setRow(r.key, { price: e.target.value })}
                      />
                      {price !== null && <p className="text-xs text-gray-500">{vnd(price)}</p>}
                    </div>
                  </div>
                  {r.description && <p className="text-xs text-gray-500">{r.description}</p>}
                </Card>
              );
            })}
          </>
        )}
      </div>

      {rows.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 space-y-2 border-t bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between text-sm">
            <span>Ẩn các món cũ không có trong ảnh</span>
            <Toggle checked={hideMissing} onChange={setHideMissing} />
          </div>
          <Button fullWidth onClick={save} loading={!!busy && !busy.startsWith("AI")} disabled={!!busy || !included.length}>
            Lưu {included.length} món vào thực đơn
          </Button>
        </div>
      )}

      {editRow && pages[editRow.page] && (
        <BoxEditor
          src={pages[editRow.page].src}
          title={editRow.name || "Ảnh món"}
          initial={editRow.box ?? DEFAULT_BOX}
          onCancel={() => setEditing(null)}
          onDone={(box) => {
            setRow(editRow.key, { box });
            setEditing(null);
          }}
        />
      )}
    </Page>
  );
}
