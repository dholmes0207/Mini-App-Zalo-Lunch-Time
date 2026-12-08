/**
 * Optional server-side OCR with an OpenAI vision model (e.g. gpt-5.4-mini).
 * The phone sends the already-compressed screenshot; we forward it to OpenAI and return
 * structured fields. The API key stays on the server. If OCR is disabled, over quota or
 * fails, the client falls back to on-device OCR (tesseract), so nothing breaks.
 */
import type { DB } from "./db-types.js";
import { HttpError } from "./errors.js";

export type OcrConfig = {
  apiKey: string;
  model: string;
  /** "none" | "minimal" | "low" … – dropped automatically if the model rejects it. */
  reasoningEffort?: string;
  perUserDaily: number;
  globalDaily: number;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export type OcrKind = "voucher" | "transfer" | "menu";

export type VoucherFields = {
  code: string | null;
  denomination: 50000 | 10000 | null;
  usesCount: number | null;
  restaurantName: string | null;
  usedAt: string | null;
};
export type TransferFields = { amount: number | null };
/** Box in thousandths of the image width / height (0–1000), top-left based. */
export type PhotoBox = { x: number; y: number; w: number; h: number };
export type MenuDish = { name: string; price: number | null; description: string | null; photo: PhotoBox | null };
export type MenuFields = { items: MenuDish[] };

const nullable = (type: string) => ({ type: [type, "null"] });

const SCHEMAS = {
  voucher: {
    type: "object",
    additionalProperties: false,
    required: ["code", "denomination", "usesCount", "restaurantName", "usedAt"],
    properties: {
      code: { ...nullable("string"), description: "Mã voucher in dưới mã QR, bắt đầu bằng TCBNV, bỏ phần trong ngoặc" },
      denomination: { ...nullable("integer"), description: "Mệnh giá trong câu 'trị giá … VNĐ': 50000 hoặc 10000" },
      usesCount: { ...nullable("integer"), description: "Số trong 'Số lượt sử dụng: N lượt'" },
      restaurantName: { ...nullable("string"), description: "Tên quán sau chữ 'tại'" },
      usedAt: { ...nullable("string"), description: "Thời gian sử dụng, định dạng 'HH:mm dd/mm/yyyy'" },
    },
  },
  transfer: {
    type: "object",
    additionalProperties: false,
    required: ["amount"],
    properties: {
      amount: { ...nullable("integer"), description: "Số tiền đã chuyển của giao dịch, đơn vị đồng (vd 10000). Không lấy số dư, phí, số tài khoản" },
    },
  },
  menu: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        description: "Các món theo thứ tự xuất hiện trên menu",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "price", "description", "photo"],
          properties: {
            name: { type: "string", description: "Tên món đúng như in trên menu (tiếng Việt có dấu)" },
            price: { ...nullable("integer"), description: "Giá, đơn vị đồng: '45k' hoặc '45.000' → 45000. Không thấy giá thì null" },
            description: { ...nullable("string"), description: "Mô tả ngắn / thành phần in dưới tên món, nếu có" },
            photo: {
              anyOf: [
                {
                  type: "object",
                  additionalProperties: false,
                  required: ["x", "y", "w", "h"],
                  properties: {
                    x: { type: "integer", description: "Mép trái, phần nghìn chiều rộng ảnh (0–1000)" },
                    y: { type: "integer", description: "Mép trên, phần nghìn chiều cao ảnh (0–1000)" },
                    w: { type: "integer", description: "Chiều rộng, phần nghìn chiều rộng ảnh" },
                    h: { type: "integer", description: "Chiều cao, phần nghìn chiều cao ảnh" },
                  },
                },
                { type: "null" },
              ],
              description: "Khung bao quanh ẢNH CHỤP / HÌNH MINH HOẠ riêng của món này (không phải dòng chữ). Không có hình riêng thì null",
            },
          },
        },
      },
    },
  },
} as const;

const PROMPTS: Record<OcrKind, string> = {
  voucher:
    "Ảnh chụp màn hình 'Áp dụng voucher thành công' của voucher nhân viên. Đọc chính xác các trường theo schema. " +
    "Trường nào không thấy rõ thì trả null, không đoán.",
  transfer:
    "Ảnh chụp màn hình xác nhận chuyển khoản ngân hàng / ví. Đọc số tiền của giao dịch theo schema. " +
    "Không thấy rõ thì trả null, không đoán.",
  menu:
    "Ảnh chụp thực đơn (menu) của một quán ăn. Liệt kê TẤT CẢ các món ăn / đồ uống có giá, theo thứ tự trên menu. " +
    "Món có nhiều size / lựa chọn giá khác nhau thì tách thành nhiều món, ghi size trong tên, vd 'Trà sữa (L)'. " +
    "Bỏ qua tiêu đề nhóm, địa chỉ, số điện thoại, khuyến mãi. Giá ghi '45k' hay '45.000' đều là 45000. " +
    "Nếu món có hình chụp / hình minh hoạ riêng thì trả khung hình đó trong 'photo' (toạ độ phần nghìn, bao trọn hình, không lấy chữ); " +
    "nếu menu chỉ có chữ thì photo = null. Không bịa món không có trên ảnh.",
};

/** Reserve one OCR call for the user today; throws 429 when a limit is reached. */
export function takeQuota(db: DB, cfg: OcrConfig, date: string, userId: number) {
  const mine = (db.prepare("SELECT count FROM ocr_usage WHERE date=? AND user_id=?").get(date, userId) as { count: number } | undefined)?.count ?? 0;
  if (mine >= cfg.perUserDaily) throw new HttpError(429, "ocr_user_limit", `Hôm nay bạn đã dùng hết ${cfg.perUserDaily} lượt đọc ảnh tự động`);
  const all = (db.prepare("SELECT COALESCE(SUM(count),0) AS n FROM ocr_usage WHERE date=?").get(date) as { n: number }).n;
  if (all >= cfg.globalDaily) throw new HttpError(429, "ocr_global_limit", "Hôm nay cả nhóm đã dùng hết lượt đọc ảnh tự động");
  db.prepare("INSERT INTO ocr_usage (date, user_id, count) VALUES (?,?,1) ON CONFLICT(date, user_id) DO UPDATE SET count = count + 1").run(date, userId);
}

/** Give the call back when OpenAI failed (the user should not lose a turn for our error). */
export function refundQuota(db: DB, date: string, userId: number) {
  db.prepare("UPDATE ocr_usage SET count = MAX(0, count - 1) WHERE date=? AND user_id=?").run(date, userId);
}

export function usageToday(db: DB, date: string) {
  return (db.prepare("SELECT COALESCE(SUM(count),0) AS n FROM ocr_usage WHERE date=?").get(date) as { n: number }).n;
}

export type TokenUsage = { input: number; output: number; reasoning: number };

/** Adds one OpenAI response's token usage to today's total (failed calls count too – OpenAI bills them). */
export function addTokens(db: DB, date: string, u: TokenUsage) {
  db.prepare(
    `INSERT INTO ocr_tokens (date, calls, input_tokens, output_tokens, reasoning_tokens) VALUES (?,1,?,?,?)
     ON CONFLICT(date) DO UPDATE SET calls = calls + 1, input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens, reasoning_tokens = reasoning_tokens + excluded.reasoning_tokens`,
  ).run(date, u.input, u.output, u.reasoning);
}

/** Token totals for `date` plus a short daily history (newest first). */
export function tokenStats(db: DB, date: string, days = 7) {
  type Row = { date: string; calls: number; input_tokens: number; output_tokens: number; reasoning_tokens: number };
  const rows = db.prepare("SELECT * FROM ocr_tokens WHERE date <= ? ORDER BY date DESC LIMIT ?").all(date, days) as Row[];
  const fmt = (r: Row) => ({
    date: r.date,
    calls: r.calls,
    input: r.input_tokens,
    output: r.output_tokens,
    reasoning: r.reasoning_tokens,
    total: r.input_tokens + r.output_tokens,
    avgPerCall: r.calls ? Math.round((r.input_tokens + r.output_tokens) / r.calls) : 0,
  });
  const today = rows.find((r) => r.date === date);
  return {
    today: today ? fmt(today) : { date, calls: 0, input: 0, output: 0, reasoning: 0, total: 0, avgPerCall: 0 },
    lastDays: rows.map((r) => ({ date: r.date, calls: r.calls, total: r.input_tokens + r.output_tokens })),
  };
}

function readUsage(body: any): TokenUsage | null {
  const u = body?.usage;
  if (!u || typeof u.input_tokens !== "number") return null;
  return { input: u.input_tokens, output: Number(u.output_tokens) || 0, reasoning: Number(u.output_tokens_details?.reasoning_tokens) || 0 };
}

function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function outputText(resp: any): string | null {
  if (typeof resp?.output_text === "string") return resp.output_text;
  for (const item of resp?.output ?? []) {
    for (const c of item?.content ?? []) {
      if (c?.type === "output_text" && typeof c.text === "string") return c.text;
      if (c?.type === "refusal") return null;
    }
  }
  return null;
}

/** Calls the OpenAI Responses API with a strict JSON schema. Throws Error with OpenAI's message on failure. */
export async function runOcr(
  cfg: OcrConfig,
  kind: OcrKind,
  image: { mime: string; bytes: Uint8Array },
  onUsage?: (u: TokenUsage) => void,
) {
  const fetchFn = cfg.fetchFn ?? fetch;
  const payload = (withReasoning: boolean) => ({
    model: cfg.model,
    ...(withReasoning && cfg.reasoningEffort ? { reasoning: { effort: cfg.reasoningEffort } } : {}),
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: PROMPTS[kind] },
          { type: "input_image", image_url: `data:${image.mime};base64,${toBase64(image.bytes)}`, detail: "high" },
        ],
      },
    ],
    text: { format: { type: "json_schema", name: kind, strict: true, schema: SCHEMAS[kind] } },
    store: false,
  });

  const call = async (withReasoning: boolean) =>
    fetchFn("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload(withReasoning)),
      // A full menu means a much longer answer than one voucher.
      signal: AbortSignal.timeout(cfg.timeoutMs ?? (kind === "menu" ? 90_000 : 25_000)),
    });

  const send = async (withReasoning: boolean) => {
    const r = await call(withReasoning);
    const b: any = await r.json().catch(() => null);
    const u = readUsage(b);
    if (u && onUsage) onUsage(u);
    return [r, b] as const;
  };

  let [res, body] = await send(true);
  // Some models don't accept a given reasoning effort – retry once without it.
  if (res.status === 400 && cfg.reasoningEffort && /reasoning/i.test(body?.error?.message ?? "")) {
    [res, body] = await send(false);
  }
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${String(body?.error?.message ?? "unknown error").slice(0, 200)}`);
  const text = outputText(body);
  if (!text) throw new Error("OpenAI returned no text");
  const raw = JSON.parse(text);
  return kind === "voucher" ? cleanVoucher(raw) : kind === "menu" ? cleanMenu(raw) : cleanTransfer(raw);
}

function cleanVoucher(r: any): VoucherFields {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const code = str(r.code)?.toUpperCase().replace(/\(.*$/, "").replace(/[^A-Z0-9]/g, "") || null;
  const d = Number(r.denomination);
  const uses = Number(r.usesCount);
  return {
    code,
    denomination: d === 50000 || d === 10000 ? d : null,
    usesCount: Number.isInteger(uses) && uses >= 1 && uses <= 20 ? uses : null,
    restaurantName: str(r.restaurantName),
    usedAt: str(r.usedAt),
  };
}

function cleanTransfer(r: any): TransferFields {
  const n = Number(r.amount);
  return { amount: Number.isInteger(n) && n >= 1000 && n <= 2_000_000 ? n : null };
}

function cleanBox(b: any): PhotoBox | null {
  if (!b || typeof b !== "object") return null;
  const n = (v: unknown) => Math.round(Number(v));
  let [x, y, w, h] = [n(b.x), n(b.y), n(b.w), n(b.h)];
  if (![x, y, w, h].every(Number.isFinite)) return null;
  x = Math.min(Math.max(x, 0), 1000);
  y = Math.min(Math.max(y, 0), 1000);
  w = Math.min(w, 1000 - x);
  h = Math.min(h, 1000 - y);
  return w >= 20 && h >= 20 ? { x, y, w, h } : null;
}

function cleanMenu(r: any): MenuFields {
  const items: MenuDish[] = [];
  for (const it of Array.isArray(r?.items) ? r.items : []) {
    const name = typeof it?.name === "string" ? it.name.trim().slice(0, 100) : "";
    if (!name) continue;
    const price = typeof it.price === "number" ? it.price : NaN; // Number(null) would be 0
    const desc = typeof it.description === "string" && it.description.trim() ? it.description.trim().slice(0, 300) : null;
    items.push({
      name,
      price: Number.isInteger(price) && price >= 0 && price <= 10_000_000 ? price : null,
      description: desc,
      photo: cleanBox(it.photo),
    });
    if (items.length >= 150) break;
  }
  return { items };
}
