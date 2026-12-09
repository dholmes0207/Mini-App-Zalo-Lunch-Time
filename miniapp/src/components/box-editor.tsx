import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "zmp-ui";

import type { PhotoBox } from "@/lib/types";

const MIN = 30; // thousandths
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

type Drag = { mode: "move" | "nw" | "ne" | "sw" | "se" | "draw"; startX: number; startY: number; box: PhotoBox };

/** Small canvas preview of a box cut from an image. */
export function CropThumb({ img, box, size = 72 }: { img: HTMLImageElement; box: PhotoBox; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const sw = (box.w / 1000) * img.naturalWidth;
    const sh = (box.h / 1000) * img.naturalHeight;
    const scale = size / Math.max(sw, sh);
    c.width = Math.max(1, Math.round(sw * scale));
    c.height = Math.max(1, Math.round(sh * scale));
    c.getContext("2d")!.drawImage(img, (box.x / 1000) * img.naturalWidth, (box.y / 1000) * img.naturalHeight, sw, sh, 0, 0, c.width, c.height);
  }, [img, box, size]);
  return <canvas ref={ref} className="rounded-lg ring-1 ring-black/10" style={{ maxWidth: size, maxHeight: size }} />;
}

/**
 * Full-screen editor for one dish-photo box on a menu photo.
 * Drag inside the box to move it, drag a corner to resize, drag on an empty area to draw a new box.
 */
export function BoxEditor({
  src,
  title,
  initial,
  onDone,
  onCancel,
}: {
  src: string;
  title: string;
  initial: PhotoBox;
  onDone: (box: PhotoBox | null) => void;
  onCancel: () => void;
}) {
  const [box, setBox] = useState<PhotoBox>(initial);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const toThousandths = (e: { clientX: number; clientY: number }) => {
    const r = area.current!.getBoundingClientRect();
    return { x: clamp(((e.clientX - r.left) / r.width) * 1000, 0, 1000), y: clamp(((e.clientY - r.top) / r.height) * 1000, 0, 1000) };
  };

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle as Drag["mode"] | undefined;
    const p = toThousandths(e);
    const mode: Drag["mode"] = handle ?? (target.dataset.box ? "move" : "draw");
    drag.current = { mode, startX: p.x, startY: p.y, box };
    area.current!.setPointerCapture(e.pointerId);
    if (mode === "draw") setBox({ x: p.x, y: p.y, w: MIN, h: MIN });
  };

  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = toThousandths(e);
    const dx = p.x - d.startX;
    const dy = p.y - d.startY;
    const b = d.box;
    let next: PhotoBox;
    if (d.mode === "move") {
      next = { ...b, x: clamp(b.x + dx, 0, 1000 - b.w), y: clamp(b.y + dy, 0, 1000 - b.h) };
    } else if (d.mode === "draw") {
      const x1 = Math.min(d.startX, p.x);
      const y1 = Math.min(d.startY, p.y);
      next = { x: x1, y: y1, w: Math.max(MIN, Math.abs(p.x - d.startX)), h: Math.max(MIN, Math.abs(p.y - d.startY)) };
    } else {
      let left = b.x;
      let top = b.y;
      let right = b.x + b.w;
      let bottom = b.y + b.h;
      if (d.mode.includes("w")) left = clamp(b.x + dx, 0, right - MIN);
      if (d.mode.includes("e")) right = clamp(right + dx, left + MIN, 1000);
      if (d.mode.includes("n")) top = clamp(b.y + dy, 0, bottom - MIN);
      if (d.mode.includes("s")) bottom = clamp(bottom + dy, top + MIN, 1000);
      next = { x: left, y: top, w: right - left, h: bottom - top };
    }
    next.w = Math.min(next.w, 1000 - next.x);
    next.h = Math.min(next.h, 1000 - next.y);
    setBox(next);
  };

  const up = () => {
    drag.current = null;
  };

  const handle = (pos: "nw" | "ne" | "sw" | "se") => {
    const style: CSSProperties = {
      [pos.includes("n") ? "top" : "bottom"]: -11,
      [pos.includes("w") ? "left" : "right"]: -11,
    };
    return <span data-handle={pos} className="absolute h-[22px] w-[22px] rounded-full border-2 border-white bg-brand-500 shadow" style={style} />;
  };

  // Portal: zmp-ui pages are transformed containers, which would trap `position: fixed`.
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex flex-col overflow-hidden bg-black pt-[env(safe-area-inset-top)] text-white">
      <div className="relative z-10 bg-black/80 p-3 text-center text-sm">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-white/70">Kéo khung để di chuyển · kéo góc để đổi cỡ · kéo ra ngoài để vẽ khung mới</p>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        <div
          ref={area}
          className="relative select-none overflow-visible"
          style={{ touchAction: "none", clipPath: "inset(-12px)" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <img src={src} alt="" draggable={false} className="block max-h-[calc(100vh-190px)] max-w-full object-contain" />
          <div
            data-box="1"
            className="absolute border-2 border-brand-500 bg-brand-500/10"
            style={{
              left: `${box.x / 10}%`,
              top: `${box.y / 10}%`,
              width: `${box.w / 10}%`,
              height: `${box.h / 10}%`,
              boxShadow: "0 0 0 9999px rgba(0,0,0,0.45)",
            }}
          >
            {handle("nw")}
            {handle("ne")}
            {handle("sw")}
            {handle("se")}
          </div>
        </div>
      </div>
      <div className="relative z-10 grid grid-cols-3 gap-2 bg-black/80 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button size="small" variant="tertiary" onClick={onCancel}>
          <span className="text-white">Huỷ</span>
        </Button>
        <Button size="small" variant="secondary" onClick={() => onDone(null)}>
          Bỏ ảnh
        </Button>
        <Button size="small" onClick={() => onDone(roundBox(box))}>
          Xong
        </Button>
      </div>
    </div>,
    document.body,
  );
}

const roundBox = (b: PhotoBox): PhotoBox => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
