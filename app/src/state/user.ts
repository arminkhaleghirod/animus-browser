import { create } from "zustand";
import { call } from "../lib/api";
import type { UserState } from "../lib/api-types";

export type Theme = "lab" | "night";
export type TourOrder = "chrono" | "release";

interface UserStore extends UserState {
  loaded: boolean;
  error: string | null;

  load: () => Promise<void>;
  setSpoilerMode: (mode: "gated" | "full") => Promise<void>;
  unlockMedia: (mediaId: string, on: boolean) => Promise<void>;
  toggleBookmark: (id: string) => Promise<void>;
  markRead: (sectionId: string, read: boolean) => Promise<void>;
  setSetting: (key: string, value: unknown) => Promise<void>;
  visit: (target: string, kind: "entity" | "tour") => void;
}

const empty: UserState = {
  spoilerMode: "unset",
  unlockedMedia: [],
  bookmarks: [],
  readSections: [],
  settings: {},
};

function applyTheme(theme: unknown) {
  document.documentElement.dataset.theme = theme === "night" ? "night" : "lab";
}

export const useUser = create<UserStore>((set, get) => ({
  ...empty,
  loaded: false,
  error: null,

  async load() {
    try {
      const state = await call("user.get", {});
      applyTheme(state.settings.theme);
      set({ ...state, loaded: true, error: null });
    } catch (err) {
      set({ loaded: true, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async setSpoilerMode(mode) {
    set({ spoilerMode: mode });
    await call("user.setSpoilerMode", { mode });
  },

  async unlockMedia(mediaId, on) {
    const current = get().unlockedMedia;
    set({ unlockedMedia: on ? [...new Set([...current, mediaId])] : current.filter((m) => m !== mediaId) });
    await call("user.unlockMedia", { mediaId, on });
  },

  async toggleBookmark(id) {
    const current = get().bookmarks;
    const on = !current.some((b) => b.id === id);
    set({
      bookmarks: on ? [{ id, createdAt: new Date().toISOString() }, ...current] : current.filter((b) => b.id !== id),
    });
    await call("user.bookmark", { id, on });
  },

  async markRead(sectionId, read) {
    const current = get().readSections;
    if (read === current.includes(sectionId)) return;
    set({ readSections: read ? [...current, sectionId] : current.filter((s) => s !== sectionId) });
    await call("user.markRead", { sectionId, read });
  },

  async setSetting(key, value) {
    set({ settings: { ...get().settings, [key]: value } });
    if (key === "theme") applyTheme(value);
    await call("user.setSetting", { key, value });
  },

  visit(target, kind) {
    void call("user.visit", { target, kind }).catch(() => undefined);
  },
}));

/** True when a spoiler that belongs to this release may be shown without asking. */
export function useSpoilerOpen(mediaId: string | undefined): boolean {
  return useUser((s) => s.spoilerMode === "full" || (mediaId !== undefined && s.unlockedMedia.includes(mediaId)));
}

export function useTheme(): Theme {
  return useUser((s) => (s.settings.theme === "night" ? "night" : "lab"));
}

export function useTourOrder(): TourOrder {
  return useUser((s) => (s.settings.tourOrder === "release" ? "release" : "chrono"));
}

/** The release whose world the reader is inside, or null for the whole saga. */
export function useScope(): string | null {
  return useUser((s) => (typeof s.settings.scope === "string" && s.settings.scope ? s.settings.scope : null));
}
