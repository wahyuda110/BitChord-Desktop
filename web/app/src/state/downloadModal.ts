import { create } from 'zustand';
import type { Track } from '@/data/music/types';

interface DownloadModalState {
  target: Track | null;
  openFor: (track: Track) => void;
  close: () => void;
}

export const useDownloadModal = create<DownloadModalState>()((set) => ({
  target: null,
  openFor: (target) => set({ target }),
  close: () => set({ target: null }),
}));
