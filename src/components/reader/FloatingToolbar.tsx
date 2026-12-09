'use client';

import { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Highlighter,
  ImagePlus,
  Minus,
  Moon,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PenTool,
  Plus,
  Sun,
} from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { READER_THEMES } from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_SWATCHES,
  type ReaderTool,
  type ThemeMode,
} from '@/types/domain';

interface FloatingToolbarProps {
  activeTool: ReaderTool;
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
  onSelectTool: (tool: ReaderTool) => void;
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
  {
    tool: 'highlight',
    label: 'Instant Highlight',
    shortcut: 'H',
    icon: Highlighter,
  },
  { tool: 'pen', label: 'Vector Ink Pen', shortcut: 'P', icon: PenTool },
  { tool: 'eraser', label: 'Stroke Eraser', shortcut: 'E', icon: Eraser },
  { tool: 'image', label: 'Insert Image', shortcut: 'I', icon: ImagePlus },
];

const INK_SWATCHES = ['#38bdf8', '#f472b6', '#4ade80', '#fde047', '#f97316', '#f4f4f5'];
const INK_WIDTHS: ReadonlyArray<{ label: string; value: number; dotSize: number }> = [
  { label: 'Fine', value: 0.0028, dotSize: 4 },
  { label: 'Medium', value: 0.0048, dotSize: 7 },
  { label: 'Bold', value: 0.0085, dotSize: 10 },
];

const THEME_BUTTONS: ReadonlyArray<{
  mode: ThemeMode;
  label: string;
  icon: typeof Moon;
}> = [
  { mode: 'dark', label: 'OLED Noir Dark', icon: Moon },
  { mode: 'sepia', label: 'Warm Sepia', icon: BookOpen },
  { mode: 'light', label: 'Pure Light', icon: Sun },
];

export function FloatingToolbar({
  activeTool,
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
  onSelectTool,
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

  return (
    <TooltipProvider delayDuration={250}>
      <div
        onMouseEnter={() => onHoverChange(true)}
        onMouseLeave={() => onHoverChange(false)}
        className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex flex-col items-center gap-2 px-3"
      >
        {/* Contextual Pen Options Sub-Pill */}
        {activeTool === 'pen' && (
          <div
            className={cn(
              'pointer-events-auto flex items-center gap-2 rounded-xl border px-2.5 py-1.5 animate-in fade-in-0 slide-in-from-bottom-2 duration-150',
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
                      'h-4 w-4 rounded-full border border-black/30 transition-transform hover:scale-110',
                      active && 'scale-110 ring-2 ring-sky-400',
                    )}
                  />
                );
              })}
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
                      'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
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

        {/* Primary Floating Glassmorphic Dock */}
        <div
          role="toolbar"
          aria-label="Reader Toolbar"
          className={cn(
            'pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border px-2 py-1.5 transition-all duration-300',
            theme.toolbar,
            autoTucked
              ? 'translate-y-8 opacity-35 hover:translate-y-0 hover:opacity-100'
              : 'translate-y-0 opacity-100',
          )}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleLeftRail}
                aria-label="Toggle Pages and Outline"
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
                  leftRailOpen ? theme.toolbarActiveButton : theme.toolbarButton,
                )}
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Pages &amp; TOC ([)</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-1 h-5 opacity-40" />

          <div className="flex items-center gap-0.5">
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
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
                        active ? theme.toolbarActiveButton : theme.toolbarButton,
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

          <Separator orientation="vertical" className="mx-1 h-5 opacity-40" />

          {/* 6 Highlight Swatches (1-6) */}
          <div className="hidden items-center gap-1 px-0.5 md:flex">
            {HIGHLIGHT_SWATCHES.map((swatch) => {
              const active =
                swatch.hex.toLowerCase() === activeHighlightColor.toLowerCase();
              return (
                <Tooltip key={swatch.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Select ${swatch.name} swatch`}
                      aria-pressed={active}
                      onClick={() => onSelectHighlightColor(swatch.hex)}
                      style={{ backgroundColor: swatch.hex }}
                      className={cn(
                        'h-4 w-4 rounded-full border border-black/25 transition-transform hover:scale-110',
                        active && 'scale-110 ring-2 ring-current ring-offset-1 ring-offset-transparent',
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipContent>
                    {swatch.name} ({swatch.shortcut})
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>

          <Separator
            orientation="vertical"
            className="mx-1 hidden h-5 opacity-40 md:block"
          />

          {/* Page Navigation */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => onJumpToPage(Math.max(1, currentPage - 1))}
              aria-label="Previous page"
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-30',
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
              className="flex items-center gap-1 font-mono text-xs"
            >
              <input
                type="text"
                inputMode="numeric"
                aria-label="Current page number"
                value={pageDraft}
                onChange={(e) => setPageDraft(e.target.value)}
                onBlur={commitPageDraft}
                className="h-7 w-10 rounded-md border border-current/15 bg-transparent text-center font-mono text-xs focus:outline-none focus:ring-1 focus:ring-sky-400"
              />
              <span className="opacity-55">/ {totalPages || '–'}</span>
            </form>

            <button
              type="button"
              disabled={totalPages === 0 || currentPage >= totalPages}
              onClick={() =>
                onJumpToPage(Math.min(totalPages, currentPage + 1))
              }
              aria-label="Next page"
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-30',
                theme.toolbarButton,
              )}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <Separator orientation="vertical" className="mx-1 h-5 opacity-40" />

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onZoomChange(zoomLevel - 0.15)}
                  aria-label="Zoom out"
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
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
                    'h-7 min-w-[3.25rem] rounded-lg px-1.5 font-mono text-xs transition-colors',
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
                    'flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
                    theme.toolbarButton,
                  )}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Zoom In (+)</TooltipContent>
            </Tooltip>
          </div>

          <Separator orientation="vertical" className="mx-1 h-5 opacity-40" />

          {/* Reading Theme Switcher */}
          <div className="flex items-center gap-0.5 rounded-xl border border-current/10 p-0.5">
            {THEME_BUTTONS.map(({ mode, label, icon: Icon }) => {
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
                        'flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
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

          <Separator orientation="vertical" className="mx-1 h-5 opacity-40" />

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleNotesDrawer}
                aria-label="Toggle Margin Notes Drawer"
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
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
