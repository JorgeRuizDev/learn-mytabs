import { shallowRef } from "vue";
import type { SongList } from "./store.ts";

/** The lists, for the top bar and the library to show the same ones. */
export const shownLists = shallowRef<SongList[]>([]);
