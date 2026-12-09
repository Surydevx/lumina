import type { ThemeMode } from '@/types/domain';

export interface ReaderThemeTokens {
  mode: ThemeMode;
  label: string;
  shellBg: string;
  topBar: string;
  rail: string;
  railMutedText: string;
  toolbar: string;
  toolbarButton: string;
  toolbarActiveButton: string;
  pageFrame: string;
  canvasFilterClass: string;
  badgeClass: string;
}

export const READER_THEMES: Record<ThemeMode, ReaderThemeTokens> = {
  dark: {
    mode: 'dark',
    label: 'OLED Noir',
    shellBg: 'bg-[#09090b] text-zinc-100',
    topBar: 'bg-[#09090b]/85 border-zinc-800/80 text-zinc-100 backdrop-blur-md',
    rail: 'bg-[#0c0c0f]/95 border-zinc-800/80 text-zinc-200',
    railMutedText: 'text-zinc-400',
    toolbar:
      'bg-zinc-950/85 border-zinc-800/90 text-zinc-100 shadow-[0_12px_40px_rgba(0,0,0,0.65)] backdrop-blur-md',
    toolbarButton:
      'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100',
    toolbarActiveButton:
      'bg-zinc-100 text-zinc-950 hover:bg-zinc-200',
    pageFrame:
      'bg-[#141414] ring-1 ring-zinc-800/80 shadow-[0_14px_44px_rgba(0,0,0,0.7)]',
    canvasFilterClass: 'pdf-canvas-oled-dark',
    badgeClass: 'border-zinc-800 bg-zinc-900/80 text-zinc-300',
  },
  sepia: {
    mode: 'sepia',
    label: 'Warm Sepia',
    shellBg: 'bg-[#ebe1cd] text-[#2c241b]',
    topBar: 'bg-[#f4ecd8]/90 border-[#d8cbb0] text-[#2c241b] backdrop-blur-md',
    rail: 'bg-[#f4ecd8]/95 border-[#d8cbb0] text-[#2c241b]',
    railMutedText: 'text-[#6e5d47]',
    toolbar:
      'bg-[#f6efdf]/90 border-[#d4c5a8] text-[#2c241b] shadow-[0_12px_36px_rgba(68,52,28,0.18)] backdrop-blur-md',
    toolbarButton:
      'text-[#6b5a44] hover:bg-[#e7dcc3] hover:text-[#2c241b]',
    toolbarActiveButton:
      'bg-[#2c241b] text-[#f6efdf] hover:bg-[#3d3226]',
    pageFrame:
      'bg-[#f7f0df] ring-1 ring-[#d6c8ac] shadow-[0_10px_32px_rgba(68,52,28,0.16)]',
    canvasFilterClass: 'pdf-canvas-sepia',
    badgeClass: 'border-[#d4c5a8] bg-[#efe5ce] text-[#5c4c38]',
  },
  light: {
    mode: 'light',
    label: 'Pure Light',
    shellBg: 'bg-[#f4f4f5] text-zinc-900',
    topBar: 'bg-white/90 border-zinc-200 text-zinc-900 backdrop-blur-md',
    rail: 'bg-white/95 border-zinc-200 text-zinc-900',
    railMutedText: 'text-zinc-500',
    toolbar:
      'bg-white/90 border-zinc-200/90 text-zinc-900 shadow-[0_12px_36px_rgba(0,0,0,0.1)] backdrop-blur-md',
    toolbarButton:
      'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950',
    toolbarActiveButton:
      'bg-zinc-900 text-zinc-50 hover:bg-zinc-800',
    pageFrame:
      'bg-white ring-1 ring-zinc-200/90 shadow-[0_10px_30px_rgba(0,0,0,0.08)]',
    canvasFilterClass: '',
    badgeClass: 'border-zinc-200 bg-zinc-100 text-zinc-700',
  },
};

/**
 * Returns the CSS filter class applied EXCLUSIVELY to the PDF <canvas>.
 * User-pasted images and vector layers must NEVER receive this class.
 */
export function getCanvasThemeFilterClass(theme: ThemeMode): string {
  return READER_THEMES[theme].canvasFilterClass;
}