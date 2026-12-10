import { create } from 'zustand';
import {
  HIGHLIGHT_SWATCHES,
  type ReaderTool,
  type TextMarkupStyle,
  type ThemeMode,
} from '@/types/domain';

interface ReaderState {
  activeDocumentId: string | null;
  activeTool: ReaderTool;
  activeMarkupStyle: TextMarkupStyle;
  activeHighlightColor: string;
  activeInkColor: string;
  activeInkWidth: number;
  selectedAnnotationId: string | null;
  currentPage: number;
  totalPages: number;
  zoomLevel: number;
  themeMode: ThemeMode;
  leftRailOpen: boolean;
  notesDrawerOpen: boolean;
  toolbarAutoHidden: boolean;

  setActiveDocumentId: (docId: string | null) => void;
  setActiveTool: (tool: ReaderTool) => void;
  setActiveMarkupStyle: (style: TextMarkupStyle) => void;
  setActiveHighlightColor: (hex: string) => void;
  setActiveInkColor: (hex: string) => void;
  setActiveInkWidth: (width: number) => void;
  setSelectedAnnotationId: (id: string | null) => void;
  setCurrentPage: (page: number) => void;
  setTotalPages: (total: number) => void;
  setZoomLevel: (zoom: number) => void;
  setThemeMode: (theme: ThemeMode) => void;
  toggleLeftRail: (open?: boolean) => void;
  toggleNotesDrawer: (open?: boolean) => void;
  setToolbarAutoHidden: (hidden: boolean) => void;
}

export const useReaderStore = create<ReaderState>((set) => ({
  activeDocumentId: null,
  activeTool: 'select',
  activeMarkupStyle: 'highlight',
  activeHighlightColor: HIGHLIGHT_SWATCHES[0].hex,
  activeInkColor: '#38bdf8',
  activeInkWidth: 0.0045,
  selectedAnnotationId: null,
  currentPage: 1,
  totalPages: 0,
  zoomLevel: 1.0,
  themeMode: 'dark',
  leftRailOpen: false,
  notesDrawerOpen: false,
  toolbarAutoHidden: false,

  setActiveDocumentId: (docId) =>
    set({ activeDocumentId: docId, selectedAnnotationId: null }),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setActiveMarkupStyle: (style) => set({ activeMarkupStyle: style }),
  setActiveHighlightColor: (hex) => set({ activeHighlightColor: hex }),
  setActiveInkColor: (hex) => set({ activeInkColor: hex }),
  setActiveInkWidth: (width) => set({ activeInkWidth: width }),
  setSelectedAnnotationId: (id) => set({ selectedAnnotationId: id }),
  setCurrentPage: (page) => set({ currentPage: Math.max(1, page) }),
  setTotalPages: (total) => set({ totalPages: Math.max(0, total) }),
  setZoomLevel: (zoom) =>
    set({ zoomLevel: Math.min(3.5, Math.max(0.5, Number(zoom.toFixed(2)))) }),
  setThemeMode: (theme) => set({ themeMode: theme }),
  toggleLeftRail: (open) =>
    set((state) => ({ leftRailOpen: open ?? !state.leftRailOpen })),
  toggleNotesDrawer: (open) =>
    set((state) => ({ notesDrawerOpen: open ?? !state.notesDrawerOpen })),
  setToolbarAutoHidden: (hidden) => set({ toolbarAutoHidden: hidden }),
}));