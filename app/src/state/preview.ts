import { create } from "zustand";

/** One shared hover preview for every file link on screen. */
interface PreviewStore {
  id: string | null;
  /** The hovered link's box in viewport coordinates. */
  anchor: { left: number; top: number; right: number; bottom: number } | null;
  show: (id: string, rect: DOMRect) => void;
  hide: (now?: boolean) => void;
  /** Keep the card open while the pointer is over it. */
  hold: () => void;
}

const OPEN_DELAY = 320;
const CLOSE_DELAY = 140;
let timer: number | undefined;

export const usePreview = create<PreviewStore>((set) => ({
  id: null,
  anchor: null,

  show(id, rect) {
    window.clearTimeout(timer);
    const anchor = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    timer = window.setTimeout(() => set({ id, anchor }), OPEN_DELAY);
  },

  hide(now) {
    window.clearTimeout(timer);
    if (now) set({ id: null, anchor: null });
    else timer = window.setTimeout(() => set({ id: null, anchor: null }), CLOSE_DELAY);
  },

  hold() {
    window.clearTimeout(timer);
  },
}));
