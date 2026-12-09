import { create } from 'zustand';

const KEY = 'morbit:local-likes';

interface LocalLikesState {
  likedIds: Record<string, boolean>;
  toggle: (videoId: string) => boolean;
  isLiked: (videoId: string) => boolean;
}

function load(): Record<string, boolean> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v === true) out[k] = true;
    }
    return out;
  } catch {
    return {};
  }
}

function save(likedIds: Record<string, boolean>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(likedIds));
  } catch {
    // Ignore storage quota
  }
}

export const useLocalLikes = create<LocalLikesState>()((set, get) => ({
  likedIds: load(),
  toggle(videoId) {
    const next = { ...get().likedIds };
    const liked = !next[videoId];
    if (liked) next[videoId] = true;
    else delete next[videoId];
    save(next);
    set({ likedIds: next });
    return liked;
  },
  isLiked(videoId) {
    return Boolean(get().likedIds[videoId]);
  },
}));
