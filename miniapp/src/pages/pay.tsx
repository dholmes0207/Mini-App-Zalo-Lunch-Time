import { useEffect, useRef, useState } from "react";
import { Button, Header, Page, useNavigate, useParams, useSnackbar } from "zmp-ui";

import { useConfirm } from "@/components/confirm";
import { QrCard } from "@/components/images";
import { PayChip, PaymentList } from "@/components/payments";
import { Card, ErrorBox, Field, inputCls, Loading, Stepper, useLoad } from "@/components/ui";
import { del, get, postForm } from "@/lib/api";
import { compressForUpload, loadImage, pickImagesWithZalo } from "@/lib/image";
import { readTransfer, readVoucher } from "@/lib/ocr";
import { useSession } from "@/lib/session";
import { vnd } from "@/lib/format";
import type { OrderPayments, Payment, RestaurantPayments } from "@/lib/types";

/** How many screenshots can be picked at once. */
const MAX_PICK = 10;

type Draft = {
  key: number;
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
  /** Reading the image (OCR) – fields are filled when done. */
  reading: string | null;
  sending: boolean;
  error: string | null;
};

/** The restaurant's QR codes: one to apply a voucher, one for bank transfer (either may be missing). */
function RestaurantQr({ qr, prefer }: { qr: RestaurantPayments["restaurantQr"]; prefer: "voucher" | "transfer" }) {
  const available = ([qr.voucherQrUrl && "voucher", qr.payQrUrl && "transfer"] as const).filter(Boolean) as ("voucher" | "transfer")[];
  const [tab, setTab] = useState<"voucher" | "transfer" | null>(null);
  if (!available.length) return null;
  const shown = tab && available.includes(tab) ? tab : available.includes(prefer) ? prefer : available[0];
  return (
    <Card className="space-y-3">
      {available.length > 1 && (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1 text-sm">
          {available.map((k) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-lg py-2 font-medium ${shown === k ? "bg-white shadow" : "text-ink-soft"}`}>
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

/** Old link /pay/:orderId (one order) → the restaurant's pooled voucher page. */
export function PayOrderRedirect() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    get<OrderPayments>(`/api/orders/${orderId}/payments`)
      .then((d) => navigate(`/pay/${d.round.id}/${d.order.restaurantId}`, { replace: true }))
      .catch((e) => setError((e as Error).message));
  }, [orderId]);
  return (
    <Page className="has-header bg-cream">
      <Header title="Gửi voucher" />
      <div className="p-4">{error ? <ErrorBox message={error} /> : <Loading />}</div>
    </Page>
  );
}

function validate(d: Draft): string | FormData {
  const f = new FormData();
  f.append("type", d.type);
  if (d.type === "voucher") {
    if (!d.denomination) return "Chọn mệnh giá voucher (50k hoặc 10k)";
    if (!d.code.trim()) return "Nhập mã voucher (dòng TCBNV… dưới mã QR)";
    f.append("voucherCode", d.code.trim());
    f.append("denomination", String(d.denomination));
    f.append("usesCount", String(d.usesCount));
    f.append("ocrRestaurantName", d.restaurantName.trim());
    f.append("ocrUsedAt", d.usedAt.trim());
    f.append("ocrRawText", d.rawText.slice(0, 2000));
  } else {
    const amount = Number(d.amount.replace(/[^\d]/g, ""));
    if (!amount) return "Nhập số tiền đã chuyển khoản";
    f.append("amount", String(amount));
  }
  f.append("image", d.upload, "voucher.jpg");
  return f;
}

function DraftCard({
  d,
  onChange,
  onRemove,
  onSend,
  index,
  count,
}: {
  d: Draft;
  onChange: (patch: Partial<Draft>) => void;
  onRemove: () => void;
  onSend: () => void;
  index: number;
  count: number;
}) {
  const locked = !!d.reading || d.sending;
  return (
    <Card className={`space-y-3 ${d.error ? "ring-2 ring-red-300" : ""}`}>
      <div className="flex gap-3">
        <img src={d.preview} alt="" className="h-40 w-28 shrink-0 rounded-lg object-cover ring-1 ring-black/10" />
        <div className="space-y-1 text-sm text-ink-soft">
          {count > 1 && (
            <p className="font-semibold text-ink">
              Ảnh {index + 1}/{count} · {d.type === "voucher" ? "voucher" : "chuyển khoản"}
            </p>
          )}
          {d.reading ? <p>{d.reading}</p> : <p>Kiểm tra lại thông tin bên dưới rồi bấm Gửi.</p>}
          {d.error && <p className="text-red-600">{d.error}</p>}
        </div>
      </div>

      {!d.reading &&
        (d.type === "voucher" ? (
          <>
            <Field label="Mệnh giá">
              <div className="grid grid-cols-2 gap-2">
                {([50000, 10000] as const).map((v) => (
                  <button
                    key={v}
                    disabled={locked}
                    onClick={() => onChange({ denomination: v })}
                    className={`rounded-xl border py-2.5 font-semibold ${d.denomination === v ? "border-brand-500 bg-orange-50 text-brand-500" : "border-gray-300"}`}
                  >
                    {vnd(v)}
                  </button>
                ))}
              </div>
            </Field>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-ink">Số lượt sử dụng</span>
              <Stepper value={d.usesCount} onChange={(v) => onChange({ usesCount: Math.max(1, v) })} max={20} />
            </div>
            <p className="text-right text-sm">
              Giá trị: <b>{vnd((d.denomination ?? 0) * d.usesCount)}</b>
            </p>
            <Field label="Mã voucher" hint="Dòng TCBNV… dưới mã QR">
              <input className={`${inputCls} font-mono uppercase`} disabled={locked} value={d.code} onChange={(e) => onChange({ code: e.target.value })} />
            </Field>
            <Field label="Quán trên voucher">
              <input className={inputCls} disabled={locked} value={d.restaurantName} onChange={(e) => onChange({ restaurantName: e.target.value })} />
            </Field>
            <Field label="Thời gian sử dụng" hint="Dạng 14:08 04/12/2026">
              <input className={inputCls} disabled={locked} value={d.usedAt} onChange={(e) => onChange({ usedAt: e.target.value })} />
            </Field>
          </>
        ) : (
          <Field label="Số tiền đã chuyển khoản">
            <input
              className={inputCls}
              inputMode="numeric"
              disabled={locked}
              value={d.amount}
              placeholder="vd 20000"
              onChange={(e) => onChange({ amount: e.target.value })}
            />
          </Field>
        ))}

      <div className="flex gap-2">
        <Button variant="secondary" fullWidth onClick={onRemove} disabled={d.sending}>
          Bỏ ảnh này
        </Button>
        <Button fullWidth onClick={onSend} loading={d.sending} disabled={locked}>
          Gửi
        </Button>
      </div>
    </Card>
  );
}

/**
 * Send voucher / transfer screenshots for a restaurant. Vouchers are pooled per restaurant: it is enough
 * that everything sent for the restaurant covers all its orders, so anyone can send for it (also people
 * who ordered elsewhere). Several screenshots can be picked at once; each is read and checked separately.
 */
export default function PayPage() {
  const { roundId, restaurantId } = useParams();
  const { me } = useSession();
  const { openSnackbar } = useSnackbar();
  const [confirm, confirmDialog] = useConfirm();
  const { data, error, loading, reload } = useLoad(
    () => get<RestaurantPayments>(`/api/rounds/${roundId}/restaurants/${restaurantId}/payments`),
    [roundId, restaurantId],
  );

  const [kind, setKind] = useState<"voucher" | "transfer">("voucher");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [picking, setPicking] = useState<string | null>(null);
  const [sendingAll, setSendingAll] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [showPeople, setShowPeople] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const keySeq = useRef(0);

  const round = data?.round;
  const pool = data?.pool;
  const isAdmin = me?.role === "admin";
  const closed = !!pool?.closedAt;
  const canSubmit = round && pool && !closed && pool.orderCount > 0 ? round.status === "locked" || (isAdmin && round.status !== "finalized") : false;
  const mine = pool?.people.find((p) => p.userId === me?.id);
  const reading = drafts.some((d) => d.reading);

  const update = (key: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  /** Add the picked images as drafts, then read them one by one (OCR is heavy on phones). */
  const handleBlobs = async (blobs: Blob[]) => {
    setPickError(null);
    const room = MAX_PICK - drafts.length;
    if (room <= 0) return setPickError(`Gửi bớt các ảnh đang chờ trước (tối đa ${MAX_PICK} ảnh một lần)`);
    if (blobs.length > room) openSnackbar({ text: `Chỉ lấy ${room} ảnh đầu (tối đa ${MAX_PICK} ảnh một lần)`, type: "warning" });
    const type = kind;
    const loaded: { key: number; img: HTMLImageElement; upload: Blob }[] = [];
    setPicking("Đang xử lý ảnh…");
    try {
      for (const blob of blobs.slice(0, room)) {
        try {
          const img = await loadImage(blob);
          const upload = await compressForUpload(img);
          loaded.push({ key: ++keySeq.current, img, upload });
        } catch (e) {
          setPickError((e as Error).message);
        }
      }
    } finally {
      setPicking(null);
    }
    if (!loaded.length) return;
    // a transfer screenshot usually pays what the restaurant is still missing
    const shortfall = pool && pool.diff < 0 && !drafts.some((d) => d.type === "transfer") ? String(-pool.diff) : "";
    setDrafts((ds) => [
      ...ds,
      ...loaded.map(({ key, img, upload }, i) => ({
        key,
        type,
        preview: img.src,
        upload,
        code: "",
        denomination: null,
        usesCount: 1,
        restaurantName: "",
        usedAt: "",
        amount: type === "transfer" && i === 0 ? shortfall : "",
        rawText: "",
        reading: "Đang chờ đọc ảnh…",
        sending: false,
        error: null,
      })),
    ]);
    let warned = false;
    for (const { key, img, upload } of loaded) {
      const progress = (t: string) => update(key, { reading: t });
      try {
        if (type === "voucher") {
          const r = await readVoucher(img, upload, !!me?.aiOcr, progress);
          update(key, {
            reading: null,
            code: r.code ?? "",
            denomination: r.denomination === 50000 || r.denomination === 10000 ? r.denomination : null,
            usesCount: r.usesCount ?? 1,
            restaurantName: r.restaurantName ?? "",
            usedAt: r.usedAt ?? "",
            rawText: r.rawText,
          });
          if (!warned && (r.ocrFailed || !r.denomination)) {
            warned = true;
            openSnackbar({ text: "Có ảnh chưa đọc đủ thông tin – hãy kiểm tra và nhập tay", type: "warning", duration: 4000 });
          }
        } else {
          const amount = await readTransfer(img, upload, !!me?.aiOcr, progress);
          setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, reading: null, amount: amount ? String(amount) : d.amount } : d)));
          if (!amount && !warned) {
            warned = true;
            openSnackbar({ text: "Chưa đọc được số tiền – hãy nhập tay", type: "warning", duration: 4000 });
          }
        }
      } catch {
        update(key, { reading: null, error: "Không đọc được ảnh – hãy nhập tay" });
      }
    }
  };

  const pickWithZalo = async () => {
    try {
      await handleBlobs(await pickImagesWithZalo(Math.max(1, MAX_PICK - drafts.length)));
    } catch (e) {
      const msg = (e as Error).message;
      if (!/hủy|huỷ|cancel|chưa chọn/i.test(msg)) setPickError(`${msg}. Thử "Chọn ảnh từ thư viện".`);
    }
  };

  /** Send one draft; returns true when it went through. */
  const sendOne = async (d: Draft): Promise<boolean> => {
    if (!data) return false;
    const form = validate(d);
    if (typeof form === "string") {
      update(d.key, { error: form });
      return false;
    }
    update(d.key, { sending: true, error: null });
    try {
      await postForm<Payment>(`/api/rounds/${data.round.id}/restaurants/${data.pool.restaurantId}/payments`, form);
      setDrafts((ds) => ds.filter((x) => x.key !== d.key));
      return true;
    } catch (e) {
      update(d.key, { sending: false, error: (e as Error).message });
      return false;
    }
  };

  const send = async (d: Draft) => {
    if (await sendOne(d)) {
      openSnackbar({ text: "Đã gửi ✅", type: "success" });
      reload();
    }
  };

  const sendAll = async () => {
    setSendingAll(true);
    let ok = 0;
    let failed = 0;
    for (const d of drafts.filter((x) => !x.reading && !x.sending)) (await sendOne(d)) ? ok++ : failed++;
    setSendingAll(false);
    if (ok) reload();
    openSnackbar({
      text: failed ? `Đã gửi ${ok} ảnh, ${failed} ảnh chưa gửi được – xem lỗi ở từng ảnh` : `Đã gửi ${ok} ảnh ✅`,
      type: failed ? "warning" : "success",
      duration: failed ? 6000 : 3000,
    });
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

  const busy = !!picking || sendingAll;
  const orderers = pool?.people.filter((p) => p.orderId !== null) ?? [];
  const helpers = pool?.people.filter((p) => p.orderId === null) ?? [];

  return (
    <Page className="has-header bg-cream pb-16">
      <Header title="Gửi voucher" />
      {confirmDialog}
      <div className="space-y-4 p-4">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && pool && (
          <>
            <Card className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-lg font-extrabold">{pool.restaurantName}</span>
                <PayChip status={pool.status} diff={pool.status === "none" ? -pool.total : pool.diff} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-lg bg-cream p-2">
                  <p className="text-xs text-ink-soft">Tổng đơn quán</p>
                  <p className="font-semibold">{vnd(pool.total)}</p>
                </div>
                <div className="rounded-lg bg-cream p-2">
                  <p className="text-xs text-ink-soft">Đã gửi</p>
                  <p className="font-semibold">{vnd(pool.paid)}</p>
                </div>
                <div className={`rounded-lg p-2 ${pool.diff < 0 ? "bg-red-50" : "bg-green-50"}`}>
                  <p className="text-xs text-ink-soft">{pool.diff < 0 ? "Quán còn thiếu" : pool.diff > 0 ? "Thừa" : "Đủ"}</p>
                  <p className={`text-base font-extrabold ${pool.diff < 0 ? "text-red-600" : "text-green-700"}`}>{vnd(Math.abs(pool.diff))}</p>
                </div>
              </div>
              <p className="text-xs text-ink-soft">
                Voucher gom chung theo quán: chỉ cần tổng của cả quán đủ tiền, người dư bù cho người thiếu. Ai cũng nộp hộ được, kể cả
                người không đặt quán này. Hạn gửi {round!.times.voucherDeadlineTime}, phần thừa không được hoàn lại.
              </p>
              {data.myOrder && (
                <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm">
                  Đơn của bạn <b>{vnd(data.myOrder.totalAmount)}</b> · bạn đã gửi <b>{vnd(mine?.sent ?? 0)}</b>
                </p>
              )}
              {!data.myOrder && mine && (
                <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800">
                  Bạn đã nộp hộ quán này <b>{vnd(mine.sent)}</b>
                </p>
              )}
              <button className="text-sm font-medium text-brand-600" onClick={() => setShowPeople((v) => !v)}>
                {showPeople ? "Ẩn" : "Xem"} {orderers.length} người đặt quán này{helpers.length ? ` và ${helpers.length} người nộp hộ` : ""}
              </button>
              {showPeople && (
                <ul className="divide-y text-sm">
                  {[...orderers, ...helpers].map((p) => (
                    <li key={p.userId} className="flex items-center justify-between gap-2 py-2">
                      <span className="min-w-0 truncate">
                        {p.userName}
                        {p.orderId === null && <span className="ml-1 text-xs text-blue-700">(nộp hộ)</span>}
                      </span>
                      <span className="tabular shrink-0 text-xs text-ink-soft">
                        {p.orderId !== null && <>đơn {vnd(p.orderTotal)} · </>}đã gửi {vnd(p.sent)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {data.restaurantQr && <RestaurantQr qr={data.restaurantQr} prefer={drafts[0]?.type ?? kind} />}

            {!canSubmit && (
              <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink">
                {closed
                  ? "Admin đã chốt voucher quán này, không gửi / xoá thêm được."
                  : pool.orderCount === 0
                    ? "Quán này chưa có ai đặt."
                    : round!.status === "finalized"
                      ? "Admin đã chốt ngày, không gửi thêm được."
                      : `Gửi voucher sau khi khoá đơn (${round!.times.hardCloseTime}).`}
              </div>
            )}

            {canSubmit && drafts.length < MAX_PICK && (
              <Card className="space-y-3">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1 text-sm">
                  {(["voucher", "transfer"] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() => setKind(k)}
                      className={`rounded-lg py-2 font-medium ${kind === k ? "bg-white shadow" : "text-ink-soft"}`}
                    >
                      {k === "voucher" ? "Ảnh voucher" : "Ảnh chuyển khoản"}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-ink-soft">
                  {kind === "voucher"
                    ? `Chụp màn hình "Áp dụng voucher thành công". Chọn được nhiều ảnh một lần (tối đa ${MAX_PICK}); app tự đọc mã, mệnh giá, số lượt, quán và ngày từng ảnh.`
                    : "Chuyển khoản phần quán còn thiếu rồi gửi ảnh xác nhận chuyển khoản (chọn được nhiều ảnh)."}
                </p>
                {/* one batch at a time: the phone reads images one after another */}
                <Button fullWidth onClick={pickWithZalo} loading={!!picking} disabled={busy || reading}>
                  {reading ? "Đang đọc ảnh…" : drafts.length ? "Chọn thêm ảnh" : "Chọn / chụp ảnh"}
                </Button>
                <button
                  className="w-full text-center text-sm text-ink-soft underline disabled:opacity-40"
                  disabled={busy || reading}
                  onClick={() => fileInput.current?.click()}
                >
                  Chọn ảnh từ thư viện
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (files.length) handleBlobs(files);
                  }}
                />
                {picking && <p className="text-center text-sm text-ink-soft">{picking}</p>}
                {pickError && <p className="text-sm text-red-600">{pickError}</p>}
              </Card>
            )}

            {drafts.map((d, i) => (
              <DraftCard
                key={d.key}
                d={d}
                index={i}
                count={drafts.length}
                onChange={(patch) => update(d.key, { ...patch, error: null })}
                onRemove={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
                onSend={() => send(d)}
              />
            ))}

            {canSubmit && drafts.length > 1 && (
              <div className="sticky bottom-3 z-10">
                <Button fullWidth onClick={sendAll} loading={sendingAll} disabled={busy || reading}>
                  {reading ? "Đang đọc ảnh…" : `Gửi tất cả ${drafts.length} ảnh · ${vnd(
                    drafts.reduce((s, d) => s + (d.type === "voucher" ? (d.denomination ?? 0) * d.usesCount : Number(d.amount.replace(/[^\d]/g, "")) || 0), 0),
                  )}`}
                </Button>
              </div>
            )}

            <Card>
              <p className="mb-1 font-medium">Ảnh đã gửi cho quán ({pool.payments.length})</p>
              <PaymentList
                payments={pool.payments}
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
