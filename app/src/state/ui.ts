import { create } from "zustand";

/** Overlays that sit above the open file. */
/** The chapter the reader has open or last had open, and the memory to pick up from. */
export interface StoryPlace {
  chapterId: string;
  title: string;
  memory: number;
}

interface UiStore {
  paletteOpen: boolean;
  assistantOpen: boolean;
  story: StoryPlace | null;
  setPalette: (open: boolean) => void;
  setAssistant: (open: boolean) => void;
  setStory: (place: StoryPlace | null) => void;
}

export const useUi = create<UiStore>((set) => ({
  paletteOpen: false,
  assistantOpen: false,
  story: null,
  setPalette: (open) => set({ paletteOpen: open }),
  setAssistant: (open) => set({ assistantOpen: open }),
  setStory: (place) => set({ story: place }),
}));
