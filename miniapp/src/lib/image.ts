import { chooseImage } from "zmp-sdk";

/** Ask Zalo for one image (album or camera) and return it as a Blob. */
export async function pickImageWithZalo(): Promise<Blob> {
  return (await pickImagesWithZalo(1))[0];
}

/** Ask Zalo for up to `count` images at once (album or camera). */
export async function pickImagesWithZalo(count: number): Promise<Blob[]> {
  const { filePaths } = await chooseImage({ count, sourceType: ["album", "camera"] });
  if (!filePaths?.length) throw new Error("Chưa chọn ảnh");
  return Promise.all(
    filePaths.slice(0, count).map(async (path) => {
      const res = await fetch(path);
      if (!res.ok) throw new Error("Không đọc được ảnh đã chọn");
      return res.blob();
    }),
  );
}

export function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("File không phải ảnh hợp lệ"));
    };
    img.src = url;
  });
}

export function drawScaled(img: HTMLImageElement, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** JPEG, longest side ≤ 1600px – keeps uploads ~150–400 KB. */
export async function compressForUpload(img: HTMLImageElement): Promise<Blob> {
  const c = drawScaled(img, 1600);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("Không nén được ảnh");
  return blob;
}

/** Grayscale + contrast stretch, helps OCR on coloured voucher boxes. */
export function preprocessForOcr(img: HTMLImageElement): HTMLCanvasElement {
  const c = drawScaled(img, 1600);
  const ctx = c.getContext("2d")!;
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  let min = 255;
  let max = 0;
  const gray = new Uint8ClampedArray(px.length / 4);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    gray[j] = g;
    if (g < min) min = g;
    if (g > max) max = g;
  }
  const range = Math.max(1, max - min);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = ((gray[j] - min) * 255) / range;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

/** JPEG with a custom longest side (menu photos need more pixels than vouchers for small text). */
export async function toJpeg(img: HTMLImageElement, maxSide: number, quality = 0.85): Promise<Blob> {
  const c = drawScaled(img, maxSide);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", quality));
  if (!blob) throw new Error("Không nén được ảnh");
  return blob;
}

/** Crop a box given in thousandths of the image size, scaled so the longest side ≤ maxSide. */
export async function cropToJpeg(img: HTMLImageElement, box: { x: number; y: number; w: number; h: number }, maxSide = 480): Promise<Blob> {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const sx = (box.x / 1000) * W;
  const sy = (box.y / 1000) * H;
  const sw = Math.max(1, (box.w / 1000) * W);
  const sh = Math.max(1, (box.h / 1000) * H);
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("Không cắt được ảnh");
  return blob;
}
