import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { saveImageToGallery } from "zmp-sdk";
import { Button, useSnackbar } from "zmp-ui";

import { fileUrl } from "@/lib/api";
import { pickImageWithZalo } from "@/lib/image";

/** Full-screen image, tap anywhere to close. */
export function ImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  // Portal: zmp-ui pages are transformed containers, which would trap `position: fixed`.
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/90 p-4" onClick={onClose}>
      <img src={src} alt="" className="max-h-full max-w-full object-contain" />
      <button className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] rounded-full bg-white/20 px-3 py-1 text-white" onClick={onClose}>
        Đóng
      </button>
    </div>,
    document.body,
  );
}

/** "Choose / take photo" via Zalo, with a plain file-input fallback (some devices block the Zalo picker). */
export function ImagePickButtons({
  label,
  onBlob,
  busy,
  size = "medium",
}: {
  label: string;
  onBlob: (b: Blob) => void;
  busy?: boolean;
  size?: "small" | "medium";
}) {
  const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const pick = async () => {
    setErr(null);
    try {
      onBlob(await pickImageWithZalo());
    } catch (e) {
      const msg = (e as Error).message;
      if (!/hủy|huỷ|cancel/i.test(msg)) setErr(`${msg}. Thử "Chọn từ thư viện".`);
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <Button size={size} onClick={pick} loading={busy} disabled={busy}>
          {label}
        </Button>
        <button className="text-sm text-gray-600 underline" disabled={busy} onClick={() => input.current?.click()}>
          Chọn từ thư viện
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onBlob(f);
        }}
      />
      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}

/** Save a server image to the phone's gallery (so it can be scanned from a voucher / banking app). */
export function useSaveImage() {
  const { openSnackbar } = useSnackbar();
  return async (path: string) => {
    const url = fileUrl(path);
    try {
      await saveImageToGallery({ imageUrl: url });
      openSnackbar({ text: "Đã lưu ảnh vào máy", type: "success" });
    } catch {
      // Permission denied / outside Zalo. No external browser (Zalo review rule 4.1): long-press the image instead.
      openSnackbar({ text: "Không lưu được ảnh. Bấm “Xem to” rồi nhấn giữ vào ảnh để lưu.", type: "error", duration: 4000 });
    }
  };
}

/** One restaurant QR code with zoom + save. */
export function QrCard({ title, hint, path }: { title: string; hint: string; path: string }) {
  const [zoom, setZoom] = useState(false);
  const save = useSaveImage();
  return (
    <div className="space-y-2 text-center">
      <p className="font-medium">{title}</p>
      <img src={fileUrl(path)} alt={title} className="mx-auto max-h-64 rounded-lg ring-1 ring-black/10" onClick={() => setZoom(true)} />
      <p className="text-xs text-gray-500">{hint}</p>
      <div className="flex justify-center gap-2">
        <Button size="small" onClick={() => save(path)}>
          Lưu ảnh QR
        </Button>
        <Button size="small" variant="secondary" onClick={() => setZoom(true)}>
          Xem to
        </Button>
      </div>
      {zoom && <ImageViewer src={fileUrl(path)} onClose={() => setZoom(false)} />}
    </div>
  );
}
