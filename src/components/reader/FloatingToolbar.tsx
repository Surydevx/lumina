'use client';

import { useEffect, useState } from 'react';
import {
  BookOpen,
  BoxSelect,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  Minus,
  Moon,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PenTool,
  Plus,
  Redo2,
  Strikethrough,
  Sun,
  Underline,
  Undo2,
} from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { ModernColorPicker } from '@/components/reader/ModernColorPicker';
import { READER_THEMES } from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_SWATCHES,
  type ReaderTool,
  type TextMarkupStyle,
  type ThemeMode,
} from '@/types/domain';

interface FloatingToolbarProps {
  activeTool: ReaderTool;
  activeMarkupStyle: TextMarkupStyle;
  activeHighlightColor: string;
  activeInkColor: string;
  activeInkWidth: number;
  currentPage: number;
  totalPages: number;
  zoomLevel: number;
  themeMode: ThemeMode;
  leftRailOpen: boolean;
  notesDrawerOpen: boolean;
  autoTucked: boolean;
  isTouchDevice: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSelectTool: (tool: ReaderTool) => void;
  onSelectMarkupStyle: (style: TextMarkupStyle) => void;
  onTriggerImagePicker: () => void;
  onSelectHighlightColor: (hex: string) => void;
  onSelectInkColor: (hex: string) => void;
  onSelectInkWidth: (width: number) => void;
  onJumpToPage: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onThemeChange: (theme: ThemeMode) => void;
  onToggleLeftRail: () => void;
  onToggleNotesDrawer: () => void;
  onHoverChange: (hovering: boolean) => void;
}

const TOOL_BUTTONS: ReadonlyArray<{
  tool: ReaderTool;
  label: string;
  shortcut: string;
  icon: typeof MousePointer2;
}> = [
  { tool: 'select', label: 'Select Text', shortcut: 'V', icon: MousePointer2 },
  { tool: 'pan', label: 'Pan / Drag Page', shortcut: 'M / Space', icon: Hand },
  {
    tool: 'highlight',
    label: 'Markup Mode',
    shortcut: 'H',
    icon: Highlighter,
  },
  {
    tool: 'area',
    label: 'Formula / Area Box',
    shortcut: 'A',
    icon: BoxSelect,
  },
  { tool: 'pen', label: 'Vector Ink Pen', shortcut: 'P', icon: PenTool },
  { tool: 'eraser', label: 'Stroke Eraser', shortcut: 'E', icon: Eraser },
  { tool: 'image', label: 'Insert Image', shortcut: 'I', icon: ImagePlus },
];

const MARKUP_STYLES: ReadonlyArray<{
  style: TextMarkupStyle;
  label: string;
  shortcut: string;
  icon: typeof Highlighter;
}> = [
  { style: 'highlight', label: 'Highlight', shortcut: 'H', icon: Highlighter },
  { style: 'underline', label: 'Underline', shortcut: 'U', icon: Underline },
  {
    style: 'strikethrough',
    label: 'Strikethrough',
    shortcut: 'S',
    icon: Strikethrough,
  },
];

const INK_SWATCHES = ['#38bdf8', '#f472b6', '#4ade80', '#fde047', '#f97316', '#f4f4f5'];
const INK_WIDTHS: ReadonlyArray<{ label: string; value: number; dotSize: number }> = [
  { label: 'Fine', value: 0.0028, dotSize: 4 },
  { label: 'Medium', value: 0.0048, dotSize: 7 },
  { label: 'Bold', value: 0.0085, dotSize: 10 },
];

const THEME_ORDER: readonly ThemeMode[] = ['dark', 'sepia', 'light'];
const THEME_META: Record<ThemeMode, { label: string; icon: typeof Moon }> = {
  dark: { label: 'OLED Noir Dark', icon: Moon },
  sepia: { label: 'Warm Sepia', icon: BookOpen },
  light: { label: 'Pure Light', icon: Sun },
};

export function FloatingToolbar({
  activeTool,
  activeMarkupStyle,
  activeHighlightColor,
  activeInkColor,
  activeInkWidth,
  currentPage,
  totalPages,
  zoomLevel,
  themeMode,
  leftRailOpen,
  notesDrawerOpen,
  autoTucked,
  isTouchDevice,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSelectTool,
  onSelectMarkupStyle,
  onTriggerImagePicker,
  onSelectHighlightColor,
  onSelectInkColor,
  onSelectInkWidth,
  onJumpToPage,
  onZoomChange,
  onThemeChange,
  onToggleLeftRail,
  onToggleNotesDrawer,
  onHoverChange,
}: FloatingToolbarProps) {
  const [pageDraft, setPageDraft] = useState(String(currentPage));
  const theme = READER_THEMES[themeMode];

  useEffect(() => {
    setPageDraft(String(currentPage));
  }, [currentPage]);

  const commitPageDraft = () => {
    const parsed = Number.parseInt(pageDraft, 10);
    if (!Number.isNaN(parsed) && totalPages > 0) {
      const clamped = Math.max(1, Math.min(totalPages, parsed));
      onJumpToPage(clamped);
      setPageDraft(String(clamped));
    } else {
      setPageDraft(String(currentPage));
    }
  };

  // Never auto-tuck on phones / touch devices!
  const effectiveTucked = !isTouchDevice && autoTucked;
  const cycleTheme = () => {
    const nextIdx = (THEME_ORDER.indexOf(themeMode) + 1) % THEME_ORDER.length;
    onThemeChange(THEME_ORDER[nextIdx]);
  };
  const ActiveThemeIcon = THEME_META[themeMode].icon;

  return (
    <TooltipProvider delayDuration={250}>
      <div
        onMouseEnter={() => onHoverChange(true)}
        onMouseLeave={() => onHoverChange(false)}
        className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex flex-col items-center gap-2 px-2 pb-[env(safe-area-inset-bottom)] sm:bottom-4 sm:px-3"
      >
        {/* Contextual Highlight / Underline / Strikethrough / Area Sub-Pill */}
        {(activeTool === 'highlight' || activeTool === 'area') && (
          <div
            className={cn(
              'pointer-events-auto flex items-center gap-2 rounded-2xl border px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] animate-in fade-in-0 slide-in-from-bottom-2 zoom-in-95 duration-200',
              theme.toolbar,
            )}
          >
            <div className="flex items-center gap-0.5 rounded-xl border border-current/10 p-0.5">
              {MARKUP_STYLES.map(({ style, label, shortcut, icon: Icon }) => {
                const active = activeMarkupStyle === style;
                return (
                  <button
                    key={style}
                    type="button"
                    title={`${label} (${shortcut})`}
                    aria-label={label}
                    onClick={() => onSelectMarkupStyle(style)}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded-lg transition-all duration-150 active:scale-90',
                      active ? theme.toolbarActiveButton : theme.toolbarButton,
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            <Separator orientation="vertical" className="h-4 opacity-35" />

            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_SWATCHES.map((swatch) => {
                const active =
                  swatch.hex.toLowerCase() === activeHighlightColor.toLowerCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={`${swatch.name} swatch`}
                    onClick={() => onSelectHighlightColor(swatch.hex)}
                    style={{ backgroundColor: swatch.hex }}
                    className={cn(
                      'h-4 w-4 rounded-full border border-black/25 transition-transform duration-150 hover:scale-115 active:scale-90',
                      active && 'scale-115 ring-2 ring-current ring-offset-1 ring-offset-transparent',
                    )}
                  />
                );
              })}
              <ModernColorPicker
                value={activeHighlightColor}
                onChange={onSelectHighlightColor}
                dockedMobile={isTouchDevice}
              />
            </div>
          </div>
        )}

        {/* Contextual Pen Options Sub-Pill */}
        {activeTool === 'pen' && (
          <div
            className={cn(
              'pointer-events-auto flex items-center gap-2 rounded-2xl border px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] animate-in fade-in-0 slide-in-from-bottom-2 zoom-in-95 duration-200',
              theme.toolbar,
            )}
          >
            <div className="flex items-center gap-1.5">
              {INK_SWATCHES.map((hex) => {
                const active = hex.toLowerCase() === activeInkColor.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Ink color ${hex}`}
                    onClick={() => onSelectInkColor(hex)}
                    style={{ backgroundColor: hex }}
                    className={cn(
                      'h-4 w-4 rounded-full border border-black/30 transition-transform duration-150 hover:scale-115 active:scale-90',
                      active && 'scale-115 ring-2 ring-sky-400',
                    )}
                  />
                );
              })}
              <ModernColorPicker
                value={activeInkColor}
                onChange={onSelectInkColor}
                dockedMobile={isTouchDevice}
              />
            </div>

            <Separator orientation="vertical" className="h-4 opacity-40" />

            <div className="flex items-center gap-1">
              {INK_WIDTHS.map((w) => {
                const active = Math.abs(activeInkWidth - w.value) < 0.0005;
                return (
                  <button
                    key={w.label}
                    type="button"
                    title={`${w.label} pen`}
                    aria-label={`${w.label} pen width`}
                    onClick={() => onSelectInkWidth(w.value)}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded-md transition-all duration-150 active:scale-90',
                      active ? theme.toolbarActiveButton : theme.toolbarButton,
                    )}
                  >
                    <span
                      className="rounded-full bg-current"
                      style={{ width: w.dotSize, height: w.dotSize }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Primary Animated Glassmorphic Dock (Responsive & Horizontally Scrollable on Mobile) */}
        <div
          role="toolbar"
          aria-label="Reader Toolbar"
          className={cn(
            'pointer-events-auto flex max-w-[calc(100vw-1rem)] items-center gap-1 overflow-x-auto no-scrollbar touch-pan-x rounded-2xl border px-2 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all duration-300 ease-out',
            theme.toolbar,
            effectiveTucked
              ? 'translate-y-8 opacity-35 hover:translate-y-0 hover:opacity-100'
              : 'translate-y-0 opacity-100',
          )}
        >
          {/* Left Rail Toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleLeftRail}
                aria-label="Toggle Pages and Outline"
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all duration-150 hover:scale-105 active:scale-90',
                  leftRailOpen ? theme.toolbarActiveButton : theme.toolbarButton,
                )}
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Pages &amp; TOC ([)</TooltipContent>
          </Tooltip>

          {/* Tools */}
          <div className="flex shrink-0 items-center gap-0.5">
            {TOOL_BUTTONS.map(({ tool, label, shortcut, icon: Icon }) => {
              const active = activeTool === tool;
              return (
                <Tooltip key={tool}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => {
                        if (tool === 'image') {
                          onTriggerImagePicker();
                        } else {
                          onSelectTool(tool);
                        }
                      }}
                      aria-label={label}
                      aria-pressed={active}
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all duration-150 hover:scale-105 active:scale-90',
                        active
                          ? cn(theme.toolbarActiveButton, 'shadow-sm')
                          : theme.toolbarButton,
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {label} ({shortcut})
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>

          <Separator orientation="vertical" className="mx-0.5 h-5 shrink-0 opacity-35" />

          {/* Undo / Redo Buttons */}
          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  aria-label="Undo last annotation"
                  className={cn(
                    'flex h-8 w-7 shrink-0 items-center justify-center rounded-xl transition-all duration-150 hover:scale-105 active:scale-90 disabled:pointer-events-none disabled:opacity-25',
                    theme.toolbarButton,
                  )}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Undo (Ctrl/⌘Z)</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  aria-label="Redo annotation"
                  className={cn(
                    'flex h-8 w-7 shrink-0 items-center justify-center rounded-xl transition-all duration-150 hover:scale-105 active:scale-90 disabled:pointer-events-none disabled:opacity-25',
                    theme.toolbarButton,
                  )}
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Redo (Ctrl/⌘⇧Z)</TooltipContent>
            </Tooltip>
          </div>

          <Separator orientation="vertical" className="mx-0.5 h-5 shrink-0 opacity-35" />

          {/* Always-Visible Page Counter */}
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => onJumpToPage(Math.max(1, currentPage - 1))}
              aria-label="Previous page"
              className={cn(
                'hidden h-7 w-7 items-center justify-center rounded-lg transition-all duration-150 active:scale-90 disabled:opacity-30 sm:flex',
                theme.toolbarButton,
              )}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitPageDraft();
              }}
              className="flex items-center gap-1 rounded-lg border border-current/15 px-1.5 py-0.5 font-mono text-[11px]"
            >
              <input
                type="text"
                inputMode="numeric"
                aria-label="Current page number"
                value={pageDraft}
                onChange={(e) => setPageDraft(e.target.value)}
                onBlur={commitPageDraft}
                className="h-6 w-7 bg-transparent text-center font-mono text-[11px] focus:outline-none sm:w-9"
              />
              <span className="shrink-0 opacity-60">
                / {totalPages || '–'}
              </span>
            </form>

            <button
              type="button"
              disabled={totalPages === 0 || currentPage >= totalPages}
              onClick={() =>
                onJumpToPage(Math.min(totalPages, currentPage + 1))
              }
              aria-label="Next page"
              className={cn(
                'hidden h-7 w-7 items-center justify-center rounded-lg transition-all duration-150 active:scale-90 disabled:opacity-30 sm:flex',
                theme.toolbarButton,
              )}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Zoom Controls (Visible on Mobile & Desktop) */}
          <Separator orientation="vertical" className="mx-0.5 h-5 shrink-0 opacity-35" />
          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onZoomChange(zoomLevel - 0.15)}
                  aria-label="Zoom out"
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-lg transition-all duration-150 active:scale-90',
                    theme.toolbarButton,
                  )}
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Zoom Out (-)</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onZoomChange(1.0)}
                  aria-label="Reset zoom to fit width"
                  className={cn(
                    'h-7 min-w-[3.1rem] rounded-lg px-1 font-mono text-xs transition-all duration-150 active:scale-95',
                    theme.toolbarButton,
                  )}
                >
                  {Math.round(zoomLevel * 100)}%
                </button>
              </TooltipTrigger>
              <TooltipContent>Fit Width (0)</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onZoomChange(zoomLevel + 0.15)}
                  aria-label="Zoom in"
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-lg transition-all duration-150 active:scale-90',
                    theme.toolbarButton,
                  )}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Zoom In (+)</TooltipContent>
            </Tooltip>
          </div>

          <Separator orientation="vertical" className="mx-0.5 h-5 shrink-0 opacity-35" />

          {/* Theme Switcher: 1-tap cycle on mobile, 3-icon segmented bar on desktop */}
          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Switch theme (current: ${THEME_META[themeMode].label})`}
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all duration-150 active:scale-90 sm:hidden',
              theme.toolbarButton,
            )}
          >
            <ActiveThemeIcon className="h-4 w-4" />
          </button>

          <div className="hidden shrink-0 items-center gap-0.5 rounded-xl border border-current/10 p-0.5 sm:flex">
            {THEME_ORDER.map((mode) => {
              const { label, icon: Icon } = THEME_META[mode];
              const active = themeMode === mode;
              return (
                <Tooltip key={mode}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => onThemeChange(mode)}
                      aria-label={label}
                      aria-pressed={active}
                      className={cn(
                        'flex h-7 w-7 items-center justify-center rounded-lg transition-all duration-150 active:scale-90',
                        active ? theme.toolbarActiveButton : theme.toolbarButton,
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>

          {/* Right Margin Notes Drawer Toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleNotesDrawer}
                aria-label="Toggle Margin Notes Drawer"
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all duration-150 hover:scale-105 active:scale-90',
                  notesDrawerOpen
                    ? theme.toolbarActiveButton
                    : theme.toolbarButton,
                )}
              >
                <PanelRight className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Margin Notes (])</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  );
}