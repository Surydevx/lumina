'use client';

import {
  Copy,
  Highlighter,
  MessageSquarePlus,
  Strikethrough,
  Underline,
  X,
} from 'lucide-react';
import { ModernColorPicker } from '@/components/reader/ModernColorPicker';
import { getPopoverAnchorRect } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_SWATCHES,
  type NormalizedRect,
  type TextMarkupStyle,
} from '@/types/domain';

export interface SelectionDraft {
  pageNumber: number;
  rects: NormalizedRect[];
  quoteText: string;
}

interface SelectionPopoverProps {
  draft: SelectionDraft;
  activeColor: string;
  activeStyle: TextMarkupStyle;
  dockedMobile: boolean;
  onStyleChange: (style: TextMarkupStyle) => void;
  onApplyMarkup: (
    color: string,
    style: TextMarkupStyle,
    openNoteEditor?: boolean,
  ) => void;
  onCopyText: (text: string) => void;
  onDismiss: () => void;
}

const STYLE_OPTIONS: ReadonlyArray<{
  style: TextMarkupStyle;
  label: string;
  icon: typeof Highlighter;
}> = [
  { style: 'highlight', label: 'Highlight', icon: Highlighter },
  { style: 'underline', label: 'Underline', icon: Underline },
  { style: 'strikethrough', label: 'Strikethrough', icon: Strikethrough },
];

export function SelectionPopover({
  draft,
  activeColor,
  activeStyle,
  dockedMobile,
  onStyleChange,
  onApplyMarkup,
  onCopyText,
  onDismiss,
}: SelectionPopoverProps) {
  const anchor = getPopoverAnchorRect(draft.rects);

  const centerXPercent = Math.min(
    84,
    Math.max(16, (anchor.x + anchor.width / 2) * 100),
  );
  const placeBelow = anchor.y < 0.14;
  const topPercent = placeBelow
    ? Math.min(92, (anchor.y + anchor.height) * 100)
    : Math.max(4, anchor.y * 100);

  return (
    <div
      data-testid="selection-popover"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={
        dockedMobile
          ? undefined
          : {
              left: `${centerXPercent}%`,
              top: `${topPercent}%`,
            }
      }
      className={cn(
        'pointer-events-auto z-50 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-950/95 px-2.5 py-2 text-zinc-100 shadow-[0_14px_44px_rgba(0,0,0,0.75)] backdrop-blur-xl animate-in fade-in-0 zoom-in-95 duration-150',
        dockedMobile
          ? 'fixed inset-x-3 bottom-[84px] mx-auto max-w-md slide-in-from-bottom-3'
          : cn(
              'absolute -translate-x-1/2',
              placeBelow ? 'mt-2' : '-translate-y-[calc(100%+10px)]',
            ),
      )}
    >
      {/* Markup Style Switcher: Highlight / Underline / Strikethrough */}
      <div className="flex items-center gap-0.5 rounded-xl border border-zinc-800 bg-zinc-900/90 p-0.5">
        {STYLE_OPTIONS.map(({ style, label, icon: Icon }) => {
          const active = activeStyle === style;
          return (
            <button
              key={style}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => onStyleChange(style)}
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-lg transition-all duration-150 active:scale-90',
                active
                  ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          );
        })}
      </div>

      <span className="h-4 w-[1px] bg-zinc-800" />

      {/* 6 Preset Swatches + Modern Spectrum Color Picker */}
      <div className="flex items-center gap-1.5">
        {HIGHLIGHT_SWATCHES.map((swatch) => {
          const isCurrent =
            swatch.hex.toLowerCase() === activeColor.toLowerCase();
          return (
            <button
              key={swatch.id}
              type="button"
              title={`${swatch.name} (${swatch.shortcut})`}
              aria-label={`Apply ${activeStyle} in ${swatch.name}`}
              onClick={() => onApplyMarkup(swatch.hex, activeStyle, false)}
              style={{ backgroundColor: swatch.hex }}
              className={cn(
                'h-5 w-5 rounded-full border border-black/30 transition-transform duration-150 hover:scale-115 active:scale-90 focus:outline-none',
                isCurrent && 'ring-2 ring-white ring-offset-1 ring-offset-zinc-950',
              )}
            />
          );
        })}

        <ModernColorPicker
          value={activeColor}
          onChange={(hex) => onApplyMarkup(hex, activeStyle, false)}
        />
      </div>

      <span className="h-4 w-[1px] bg-zinc-800" />

      {/* Apply + Note */}
      <button
        type="button"
        title="Save and attach note"
        aria-label="Apply markup and attach note"
        onClick={() => onApplyMarkup(activeColor, activeStyle, true)}
        className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50 active:scale-95"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Note</span>
      </button>

      {/* Copy */}
      <button
        type="button"
        title="Copy quote"
        aria-label="Copy selected text"
        onClick={() => onCopyText(draft.quoteText)}
        className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50 active:scale-95"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>

      {dockedMobile && (
        <button
          type="button"
          aria-label="Dismiss selection bar"
          onClick={onDismiss}
          className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
