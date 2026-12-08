/**
 * Reads a voucher screenshot on the phone:
 *  - QR code → voucher code (jsQR, reliable)
 *  - Vietnamese text → value, number of uses, restaurant, time (tesseract.js, loaded lazily;
 *    engine + language data ≈ 5 MB are downloaded from CDN the first time, then cached)
 * Members an admin allowed (and admins) try AI OCR (OpenAI) on the server first – faster, no 5 MB
 * download, better at the "số lượt" box and bank screenshots. Any AI error falls back to the above;
 * everyone else only uses the on-device reader, so the team's OpenAI key isn't used by strangers.
 * Everything is a suggestion – the user confirms / edits before sending.
 */
import jsQR from "jsqr";
import { ApiError, postForm } from "./api";
import { drawScaled, preprocessForOcr } from "./image";
import { parseDenomination, parseTransferAmount, parseVoucherText, type VoucherRead } from "./voucher-parse";

export type OcrResult = VoucherRead & { rawText: string; ocrFailed: boolean; source: "ai" | "device" };

// ---------- AI OCR on the server ----------
/** Set when the server says AI OCR is off / out of quota, so we stop asking during this session. */
let aiUnavailable = false;

async function readWithAi<T>(kind: "voucher" | "transfer", upload: Blob, useAi: boolean, onProgress?: (p: string) => void): Promise<T | null> {
  if (!useAi || aiUnavailable) return null;
  onProgress?.("Đang đọc ảnh bằng AI…");
  const fd = new FormData();
  fd.append("kind", kind);
  fd.append("image", upload, "image.jpg");
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 30_000));
    const r = await Promise.race([postForm<{ fields: T }>("/api/ocr", fd), timeout]);
    return r.fields;
  } catch (e) {
    if (e instanceof ApiError && (e.code === "ocr_disabled" || e.status === 429 || e.status === 403)) aiUnavailable = true;
    return null;
  }
}

function readQr(img: HTMLImageElement): string | null {
  for (const side of [1000, 1600, 700]) {
    const c = drawScaled(img, side);
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    const qr = jsQR(d.data, d.width, d.height, { inversionAttempts: "attemptBoth" });
    if (qr?.data) return qr.data;
  }
  return null;
}

type TLine = { text: string; bbox: { y0: number; y1: number } };
type TWorker = { recognize: (img: HTMLCanvasElement) => Promise<{ data: { text: string; lines?: TLine[] } }> };

/**
 * "Số lượt sử dụng: 2 lượt" sits in a coloured box that full-page OCR often skips.
 * Re-read thin horizontal strips just below the "… giá trị hóa đơn" line.
 */
async function findUsesCount(worker: TWorker, img: HTMLImageElement, lines: TLine[] | undefined, ocrCanvasHeight: number) {
  const plain = drawScaled(img, 1600);
  const h = plain.height;
  const anchor = lines?.find((l) => /h[óo]a\s*đ[ơo]n|gi[áa]\s*tr[ịi]/i.test(l.text));
  const start = anchor ? (anchor.bbox.y0 / ocrCanvasHeight) * h : 0.3 * h;
  for (let k = 0; k < 6; k++) {
    const top = Math.round(start + k * 0.025 * h);
    const strip = document.createElement("canvas");
    strip.width = plain.width;
    strip.height = Math.round(0.06 * h);
    strip.getContext("2d")!.drawImage(plain, 0, -top);
    const { data } = await worker.recognize(strip);
    const m = data.text.match(/(\d{1,2})\s*l[ưu][ợo]t/i);
    if (m) return Number(m[1]);
  }
  return null;
}
/**
 * The "Voucher cho CBNV trị giá 50.000 VNĐ" line is sometimes garbled in the full-page pass.
 * Re-read that line (or, if not found, thin strips in the upper part) enlarged 2×.
 */
async function findDenomination(worker: TWorker, img: HTMLImageElement, lines: TLine[] | undefined, ocrCanvasHeight: number) {
  const plain = drawScaled(img, 1600);
  const h = plain.height;
  const readStrip = async (top: number, height: number) => {
    const strip = document.createElement("canvas");
    strip.width = plain.width * 2;
    strip.height = Math.max(20, Math.round(height * 2));
    const ctx = strip.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(plain, 0, top, plain.width, height, 0, 0, strip.width, strip.height);
    const { data } = await worker.recognize(strip);
    return parseDenomination(data.text.replace(/\s+/g, " "));
  };
  const anchor = lines?.find((l) => /CBNV|tr[ịi]\s*gi[áa]|voucher\s*cho/i.test(l.text));
  if (anchor) {
    const y0 = (anchor.bbox.y0 / ocrCanvasHeight) * h;
    const y1 = (anchor.bbox.y1 / ocrCanvasHeight) * h;
    const pad = (y1 - y0) * 0.6;
    const d = await readStrip(Math.max(0, y0 - pad), y1 - y0 + 2 * pad);
    if (d) return d;
  }
  for (let k = 0; k < 8; k++) {
    const d = await readStrip(Math.round((0.12 + k * 0.04) * h), Math.round(0.06 * h));
    if (d) return d;
  }
  return null;
}

let workerPromise: Promise<TWorker> | null = null;
/** Progress callback of the read currently running (the worker is shared, so route through this). */
let currentProgress: ((p: string) => void) | undefined;

async function getWorker(): Promise<TWorker> {
  workerPromise ??= (async () => {
    currentProgress?.("Đang tải bộ đọc chữ (lần đầu ~5MB)…");
    const { createWorker } = await import("tesseract.js");
    return (await createWorker("vie", 1, {
      logger: (m: { status: string; progress: number }) => {
        if (m.status === "recognizing text") currentProgress?.(`Đang đọc chữ… ${Math.round(m.progress * 100)}%`);
      },
    })) as unknown as TWorker;
  })().catch((e) => {
    workerPromise = null;
    throw e;
  });
  return workerPromise;
}

export async function readVoucher(img: HTMLImageElement, upload: Blob, useAi: boolean, onProgress?: (p: string) => void): Promise<OcrResult> {
  onProgress?.("Đang đọc mã QR…");
  const qr = readQr(img);

  const ai = await readWithAi<VoucherRead>("voucher", upload, useAi, onProgress);
  if (ai && (ai.denomination || ai.code || qr)) {
    return { ...ai, code: qr?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || ai.code, rawText: "", ocrFailed: false, source: "ai" };
  }

  currentProgress = onProgress;
  try {
    const worker = await getWorker();
    onProgress?.("Đang đọc chữ…");
    const canvas = preprocessForOcr(img);
    const { data } = await worker.recognize(canvas);
    const parsed = parseVoucherText(data.text, qr);
    if (parsed.denomination === null) {
      onProgress?.("Đang đọc mệnh giá…");
      parsed.denomination = await findDenomination(worker, img, data.lines, canvas.height).catch(() => null);
    }
    if (parsed.usesCount === null) {
      onProgress?.("Đang đọc số lượt…");
      parsed.usesCount = await findUsesCount(worker, img, data.lines, canvas.height).catch(() => null);
    }
    return { ...parsed, rawText: data.text, ocrFailed: false, source: "device" };
  } catch {
    // OCR engine unavailable (network / webview) – still return the QR code if we got it.
    return { ...parseVoucherText("", qr), rawText: "", ocrFailed: true, source: "device" };
  } finally {
    currentProgress = undefined;
  }
}

/** Reads the transferred amount from a bank-transfer confirmation screenshot (null if not found). */
export async function readTransfer(img: HTMLImageElement, upload: Blob, useAi: boolean, onProgress?: (p: string) => void): Promise<number | null> {
  const ai = await readWithAi<{ amount: number | null }>("transfer", upload, useAi, onProgress);
  if (ai?.amount) return ai.amount;
  currentProgress = onProgress;
  try {
    const worker = await getWorker();
    onProgress?.("Đang đọc số tiền…");
    const { data } = await worker.recognize(preprocessForOcr(img));
    return parseTransferAmount(data.text);
  } catch {
    return null;
  } finally {
    currentProgress = undefined;
  }
}
