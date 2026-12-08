import { useRef, useState } from "react";
import { Button, Header, Page, useParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { QrCard } from "@/components/images";
import { PayChip, PaymentList } from "@/components/payments";
import { Card, ErrorBox, Field, inputCls, Loading, Stepper, useLoad } from "@/components/ui";
import { del, get, postForm } from "@/lib/api";
import { compressForUpload, loadImage, pickImageWithZalo } from "@/lib/image";
import { readTransfer, readVoucher } from "@/lib/ocr";
import { useSession } from "@/lib/session";
import { vnd } from "@/lib/format";
import type { OrderPayments, Payment } from "@/lib/types";

type Draft = {
  type: "voucher" | "transfer";
  preview: string;
  upload: Blob;
  code: string;
  denomination: 50000 | 10000 | null;
  usesCount: number;
  restaurantName: string;
  usedAt: string;
  amount: string;
  rawText: string;
};

/** The restaurant's QR codes: one to apply a voucher, one for bank transfer (either may be missing). */
function RestaurantQr({ qr, prefer }: { qr: OrderPayments["restaurantQr"]; prefer: "voucher" | "transfer" }) {
  const available = ([qr.voucherQrUrl && "voucher", qr.payQrUrl && "transfer"] as const).filter(Boolean) as ("voucher" | "transfer")[];
  const [tab, setTab] = useState<"voucher" | "transfer" | null>(null);
  if (!available.length) return null;
  const shown = tab && available.includes(tab) ? tab : available.includes(prefer) ? prefer : available[0];
  return (
    <Card className="space-y-3">
      {available.length > 1 && (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1 text-sm">
          {available.map((k) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-lg py-2 font-medium ${shown === k ? "bg-white shadow" : "text-gray-500"}`}>
              {k === "voucher" ? "QR áp voucher" : "QR chuyển khoản"}
            </button>
          ))}
        </div>
      )}
      {shown === "voucher" ? (
        <QrCard
          key="voucher"
          title="QR áp voucher của quán"
          hint="Lưu ảnh → mở app voucher → quét mã → chọn ảnh vừa lưu. Áp xong thì chụp màn hình gửi bên dưới."
          path={qr.voucherQrUrl!}
        />
      ) : (
        <QrCard
          key="transfer"
          title="QR chuyển khoản của quán"
          hint="Lưu ảnh → mở app ngân hàng → quét QR → chọn ảnh vừa lưu. Chuyển xong thì gửi ảnh xác nhận bên dưới."
          path={qr.payQrUrl!}
        />
      )}
    </Card>
  );
}

/** Send voucher / transfer screenshots for one order (own order or on behalf of someone). */
export default function PayPage() {
  const { orderId } = useParams();
  const { me } = useSession();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const { data, error, loading, reload } = useLoad(() => get<OrderPayments>(`/api/orders/${orderId}/payments`), [orderId]);

  const [kind, setKind] = useState<"voucher" | "transfer">("voucher");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const round = data?.round;
  const pay = data?.order.payment;
  const isAdmin = me?.role === "admin";
  const closed = !!pay?.closedAt;
  const canSubmit = round && !closed ? round.status === "locked" || (isAdmin && round.status !== "finalized") : false;

  const handleBlob = async (blob: Blob) => {
    setPickError(null);
    setBusy("Đang xử lý ảnh…");
    try {
      const img = await loadImage(blob);
      const upload = await compressForUpload(img);
      const base: Draft = {
        type: kind,
        preview: img.src,
        upload,
        code: "",
        denomination: null,
        usesCount: 1,
        restaurantName: "",
        usedAt: "",
        amount: kind === "transfer" && pay && pay.diff < 0 ? String(-pay.diff) : "",
        rawText: "",
      };
      setDraft(base);
      if (kind === "voucher") {
        const r = await readVoucher(img, upload, !!me?.aiOcr, setBusy);
        setDraft({
          ...base,
          code: r.code ?? "",
          denomination: r.denomination === 50000 || r.denomination === 10000 ? r.denomination : null,
          usesCount: r.usesCount ?? 1,
          restaurantName: r.restaurantName ?? "",
          usedAt: r.usedAt ?? "",
          rawText: r.rawText,
        });
        if (r.ocrFailed) openSnackbar({ text: "Không đọc được chữ trên ảnh – hãy kiểm tra và nhập tay", type: "warning", duration: 4000 });
        else if (!r.denomination) openSnackbar({ text: "Chưa đọc được mệnh giá – hãy chọn 50k hoặc 10k", type: "warning", duration: 4000 });
      } else {
        const amount = await readTransfer(img, upload, !!me?.aiOcr, setBusy);
        if (amount) setDraft({ ...base, amount: String(amount) });
        else openSnackbar({ text: "Chưa đọc được số tiền – hãy nhập tay", type: "warning", duration: 4000 });
      }
    } catch (e) {
      setPickError((e as Error).message);
      setDraft(null);
    } finally {
      setBusy(null);
    }
  };

  const pickWithZalo = async () => {
    try {
      await handleBlob(await pickImageWithZalo());
    } catch (e) {
      const msg = (e as Error).message;
      if (!/hủy|huỷ|cancel/i.test(msg)) setPickError(`${msg}. Thử "Chọn ảnh từ thư viện".`);
    }
  };

  const submit = async () => {
    if (!draft || !data) return;
    const f = new FormData();
    f.append("type", draft.type);
    if (draft.type === "voucher") {
      if (!draft.denomination) return openSnackbar({ text: "Chọn mệnh giá voucher (50k hoặc 10k)", type: "error" });
      if (!draft.code.trim()) return openSnackbar({ text: "Nhập mã voucher (dòng TCBNV… dưới mã QR)", type: "error" });
      f.append("voucherCode", draft.code.trim());
      f.append("denomination", String(draft.denomination));
      f.append("usesCount", String(draft.usesCount));
      f.append("ocrRestaurantName", draft.restaurantName.trim());
      f.append("ocrUsedAt", draft.usedAt.trim());
      f.append("ocrRawText", draft.rawText.slice(0, 2000));
    } else {
      const amount = Number(draft.amount.replace(/[^\d]/g, ""));
      if (!amount) return openSnackbar({ text: "Nhập số tiền đã chuyển khoản", type: "error" });
      f.append("amount", String(amount));
    }
    f.append("image", draft.upload, "voucher.jpg");
    setBusy("Đang gửi…");
    try {
      await postForm<Payment>(`/api/orders/${data.order.id}/payments`, f);
      openSnackbar({ text: "Đã gửi ✅", type: "success" });
      setDraft(null);
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error", duration: 6000 });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (p: Payment) => {
    if (!(await confirm("Xoá ảnh này?"))) return;
    try {
      await del(`/api/payments/${p.id}`);
      reload();
    } catch (e) {
      openSnackbar({ text: (e as Error).message, type: "error" });
    }
  };

  const setD = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <Page className="has-header bg-gray-50 pb-16">
      <Header title="Gửi voucher" />
      {confirmDialog}
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && pay && (
          <>
            <Card className="space-y-2">
              {!data.isMine && (
                <p className="rounded-lg bg-blue-50 p-2 text-sm text-blue-800">
                  Bạn đang gửi hộ cho <b>{data.ownerName}</b>
                </p>
              )}
              <div className="flex items-center justify-between">
                <span className="font-semibold">{data.order.restaurantName}</span>
                <PayChip status={pay.status} diff={pay.diff} />
              </div>
              <p className="text-sm text-gray-600">
                {data.order.items.map((i) => `${i.name} x${i.quantity}`).join(", ")}
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-lg bg-gray-50 p-2">
                  <p className="text-xs text-gray-500">Đơn</p>
                  <p className="font-semibold">{vnd(pay.total)}</p>
                </div>
                <div className="rounded-lg bg-gray-50 p-2">
                  <p className="text-xs text-gray-500">Đã gửi</p>
                  <p className="font-semibold">{vnd(pay.paid)}</p>
                </div>
                <div className="rounded-lg bg-gray-50 p-2">
                  <p className="text-xs text-gray-500">{pay.diff < 0 ? "Còn thiếu" : "Thừa"}</p>
                  <p className={`font-semibold ${pay.diff < 0 ? "text-red-600" : ""}`}>{vnd(Math.abs(pay.diff))}</p>
                </div>
              </div>
              <p className="text-xs text-gray-500">
                Hạn gửi {round!.times.voucherDeadlineTime}. Phần thừa không được hoàn lại.
              </p>
            </Card>

            {data.restaurantQr && <RestaurantQr qr={data.restaurantQr} prefer={draft?.type ?? kind} />}

            {!canSubmit && (
              <div className="rounded-xl bg-gray-100 p-3 text-sm text-gray-700">
                {closed
                  ? "Admin đã chốt voucher quán này, không gửi / xoá thêm được."
                  : round!.status === "finalized" ? "Admin đã chốt ngày, không gửi thêm được." : `Gửi voucher sau khi khoá đơn (${round!.times.hardCloseTime}).`}
              </div>
            )}

            {canSubmit && !draft && (
              <Card className="space-y-3">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1 text-sm">
                  {(["voucher", "transfer"] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() => setKind(k)}
                      className={`rounded-lg py-2 font-medium ${kind === k ? "bg-white shadow" : "text-gray-500"}`}
                    >
                      {k === "voucher" ? "Ảnh voucher" : "Ảnh chuyển khoản"}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-500">
                  {kind === "voucher"
                    ? 'Chụp màn hình "Áp dụng voucher thành công". App sẽ tự đọc mã, mệnh giá, số lượt, quán và ngày.'
                    : "Chuyển khoản phần thiếu cho quán rồi gửi ảnh xác nhận chuyển khoản."}
                </p>
                <Button fullWidth onClick={pickWithZalo} loading={!!busy} disabled={!!busy}>
                  Chọn / chụp ảnh
                </Button>
                <button className="w-full text-center text-sm text-gray-600 underline" onClick={() => fileInput.current?.click()}>
                  Chọn ảnh từ thư viện
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) handleBlob(f);
                  }}
                />
                {busy && <p className="text-center text-sm text-gray-600">{busy}</p>}
                {pickError && <p className="text-sm text-red-600">{pickError}</p>}
              </Card>
            )}

            {draft && (
              <Card className="space-y-3">
                <div className="flex gap-3">
                  <img src={draft.preview} alt="" className="h-40 w-28 shrink-0 rounded-lg object-cover ring-1 ring-black/10" />
                  <div className="text-sm text-gray-600">
                    {busy ? <p>{busy}</p> : <p>Kiểm tra lại thông tin bên dưới rồi bấm Gửi.</p>}
                  </div>
                </div>

                {draft.type === "voucher" ? (
                  <>
                    <Field label="Mệnh giá">
                      <div className="grid grid-cols-2 gap-2">
                        {([50000, 10000] as const).map((d) => (
                          <button
                            key={d}
                            onClick={() => setD({ denomination: d })}
                            className={`rounded-xl border py-2.5 font-semibold ${draft.denomination === d ? "border-[#F0582A] bg-orange-50 text-[#F0582A]" : "border-gray-300"}`}
                          >
                            {vnd(d)}
                          </button>
                        ))}
                      </div>
                    </Field>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-700">Số lượt sử dụng</span>
                      <Stepper value={draft.usesCount} onChange={(v) => setD({ usesCount: Math.max(1, v) })} max={20} />
                    </div>
                    <p className="text-right text-sm">
                      Giá trị: <b>{vnd((draft.denomination ?? 0) * draft.usesCount)}</b>
                    </p>
                    <Field label="Mã voucher" hint="Dòng TCBNV… dưới mã QR">
                      <input className={`${inputCls} font-mono uppercase`} value={draft.code} onChange={(e) => setD({ code: e.target.value })} />
                    </Field>
                    <Field label="Quán trên voucher">
                      <input className={inputCls} value={draft.restaurantName} onChange={(e) => setD({ restaurantName: e.target.value })} />
                    </Field>
                    <Field label="Thời gian sử dụng" hint="Dạng 14:08 04/12/2026">
                      <input className={inputCls} value={draft.usedAt} onChange={(e) => setD({ usedAt: e.target.value })} />
                    </Field>
                  </>
                ) : (
                  <Field label="Số tiền đã chuyển khoản">
                    <input className={inputCls} inputMode="numeric" value={draft.amount} placeholder="vd 20000" onChange={(e) => setD({ amount: e.target.value })} />
                  </Field>
                )}

                <div className="flex gap-2">
                  <Button variant="secondary" fullWidth onClick={() => setDraft(null)} disabled={!!busy}>
                    Huỷ
                  </Button>
                  <Button fullWidth onClick={submit} loading={busy === "Đang gửi…"} disabled={!!busy}>
                    Gửi
                  </Button>
                </div>
              </Card>
            )}

            <Card>
              <p className="mb-1 font-medium">Ảnh đã gửi ({pay.payments.length})</p>
              <PaymentList
                payments={pay.payments}
                onDelete={round!.status === "finalized" || closed ? undefined : remove}
                canDelete={(p) => isAdmin || p.submittedBy === me?.id}
              />
            </Card>
          </>
        )}
      </div>
    </Page>
  );
}
