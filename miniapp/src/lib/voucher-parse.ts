/** Pure parsing of OCR text from a "Áp dụng voucher thành công" screenshot. */
export type VoucherRead = {
  code: string | null;
  denomination: number | null;
  usesCount: number | null;
  restaurantName: string | null;
  usedAt: string | null; // "HH:mm dd/mm/yyyy"
};

export function parseVoucherText(text: string, qrCode: string | null): VoucherRead {
  const flat = text.replace(/\s+/g, " ");

  const codeFromText = flat.match(/\b(TCBNV[A-Z0-9]{4,})/)?.[1]?.replace(/\(.*$/, "") ?? null;
  const code = (qrCode?.trim() || codeFromText)?.toUpperCase().replace(/[^A-Z0-9]/g, "") || null;

  const denomination = parseDenomination(flat);

  const um = flat.match(/(?:s[ốô]\s*)?l[ưu][ợo]t\s*s[ửu]\s*d[ụu]ng\s*:?\s*(\d{1,2})/i) ?? flat.match(/(\d{1,2})\s*l[ưu][ợo]t\b/i);
  const usesCount = um ? Number(um[1]) : null;

  const tm = flat.match(/l[úu]c\s*(\d{1,2}[:.]\d{2})\s*ng[àa]y\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  const usedAt = tm ? `${tm[1].replace(".", ":")} ${tm[2]}` : (flat.match(/(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1] ?? null);

  // restaurant is on the line after "Đã sử dụng ... tại"
  const rm = text.match(/\bt[ạa]i\s+([^\n]+)/i);
  const restaurantName = rm ? rm[1].trim().replace(/[|]+$/, "").trim() || null : null;

  return { code, denomination, usesCount, restaurantName, usedAt };
}

/** OCR often confuses letters and digits inside numbers ("5O.OOO", "S0.000", "l0.000"). */
function fixDigits(s: string) {
  return s.replace(/[OoQD]/g, "0").replace(/[Ss]/g, "5").replace(/[Il|!]/g, "1").replace(/B/g, "8");
}

/** 50.000 or 10.000 from "Voucher cho CBNV trị giá 50.000 VNĐ", tolerant to OCR noise. */
export function parseDenomination(flat: string): 50000 | 10000 | null {
  const pick = (raw: string): 50000 | 10000 | null => {
    const n = Number(fixDigits(raw).replace(/[^\d]/g, ""));
    if (n === 50000 || n === 50) return 50000;
    if (n === 10000 || n === 10) return 10000;
    return null;
  };
  // 1) the number right after "trị giá" (accents often lost / misread)
  const m1 = flat.match(/t\S{0,2}\s*g\S{0,2}\s+([0-9OoQDSsIl|!.,\s]{2,10}?)\s*(?:V\s*[NM]|đ|d\b)/i);
  if (m1) {
    const d = pick(m1[1]);
    if (d) return d;
  }
  // 2) anything that looks like 50.000 / 10.000 followed by VND
  const m2 = flat.match(/(?:^|[^\d])([5S1Il|][0OoQD])\s*[.,]?\s*([0OoQD]{3})\s*V\s*[NM]/);
  if (m2) {
    const d = pick(m2[1] + m2[2]);
    if (d) return d;
  }
  // 3) a bare 50.000 / 10.000 anywhere
  if (/(?:^|[^\d])50[.,]000(?![\d])/.test(flat)) return 50000;
  if (/(?:^|[^\d])10[.,]000(?![\d])/.test(flat)) return 10000;
  return null;
}

/** String.matchAll without needing ES2020 (older Zalo webviews). `re` must have the g flag. */
function allMatches(s: string, re: RegExp): RegExpExecArray[] {
  const out: RegExpExecArray[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    out.push(m);
    if (m[0] === "") re.lastIndex++;
  }
  return out;
}

/**
 * Amount on a bank-transfer confirmation ("Chuyển tiền thành công 10,000 VND", "-10.000đ",
 * "VND 10,000"…). Prefers numbers with a currency marker; ignores times, dates, account numbers.
 */
export function parseTransferAmount(text: string): number | null {
  const flat = text.replace(/\s+/g, " ");
  const NUM = "[+-]?\\s?(\\d{1,3}(?:[.,]\\s?\\d{3})+)";
  const ok = (raw: string) => {
    const n = Number(raw.replace(/[^\d]/g, ""));
    return n >= 1000 && n <= 2_000_000 ? n : null;
  };
  const withCurrency = [
    new RegExp(`${NUM}\\s*(?:VN[DĐ]|đ|₫|d\\b)`, "gi"),
    new RegExp(`(?:VN[DĐ]|₫)\\s*${NUM}`, "gi"),
  ];
  // earliest match wins: the amount is the headline of the confirmation screen
  let best: { at: number; n: number } | null = null;
  for (const re of withCurrency) {
    for (const m of allMatches(flat, re)) {
      const n = ok(m[1]);
      if (n && (!best || m.index! < best.at)) best = { at: m.index!, n };
    }
  }
  if (best) return best.n;
  // no currency marker read: first separated number after "thành công", else first at all
  const after = flat.split(/th[àa]nh\s*c[ôo]ng/i)[1] ?? flat;
  for (const m of allMatches(after, new RegExp(NUM, "g"))) {
    const n = ok(m[1]);
    if (n) return n;
  }
  return null;
}
