'use client';

import { useRef } from 'react';
import { Copy, MessageSquarePlus, Palette } from 'lucide-react';
import { getPopoverAnchorRect } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import { HIGHLIGHT_SWATCHES, type NormalizedRect } from '@/types/domain';

export interface SelectionDraft {
  pageNumber: number;
  rects: NormalizedRect[];
  quoteText: string;
}

interface SelectionPopoverProps {
  draft: SelectionDraft;
  activeColor: string;
  onHighlight: (color: string, openNoteEditor?: boolean) => void;
  onCopyText: (text: string) => void;
}

export function SelectionPopover({
  draft,
  activeColor,
  onHighlight,
  onCopyText,
}: SelectionPopoverProps) {
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const anchor = getPopoverAnchorRect(draft.rects);

  const centerXPercent = Math.min(
    86,
    Math.max(14, (anchor.x + anchor.width / 2) * 100),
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
      style={{
        left: `${centerXPercent}%`,
        top: `${topPercent}%`,
      }}
      className={cn(
        'pointer-events-auto absolute z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/95 px-2.5 py-1.5 text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-100',
        placeBelow ? 'mt-2' : '-translate-y-[calc(100%+10px)]',
      )}
    >
      {/* 6 Preset Highlight Swatches */}
      <div className="flex items-center gap-1.5">
        {HIGHLIGHT_SWATCHES.map((swatch) => {
          const isCurrent =
            swatch.hex.toLowerCase() === activeColor.toLowerCase();
          return (
            <button
              key={swatch.id}
              type="button"
              title={`${swatch.name} (${swatch.shortcut})`}
              aria-label={`Highlight in ${swatch.name}`}
              onClick={() => onHighlight(swatch.hex, false)}
              style={{ backgroundColor: swatch.hex }}
              className={cn(
                'h-5 w-5 rounded-full border border-black/30 transition-transform hover:scale-110 focus:outline-none',
                isCurrent && 'ring-2 ring-white ring-offset-1 ring-offset-zinc-950',
              )}
            />
          );
        })}

        {/* Custom Hex Color Picker */}
        <div className="relative flex items-center">
          <button
            type="button"
            title="Custom hex highlight color"
            aria-label="Pick custom highlight color"
            onClick={() => colorInputRef.current?.click()}
            className="flex h-5 w-5 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white"
          >
            <Palette className="h-3 w-3" />
          </button>
          <input
            ref={colorInputRef}
            type="color"
            defaultValue={activeColor}
            aria-label="Custom highlight hex color input"
            onChange={(e) => onHighlight(e.target.value, false)}
            className="sr-only"
          />
        </div>
      </div>

      <span className="mx-0.5 h-4 w-[1px] bg-zinc-800" />

      {/* Highlight + Note */}
      <button
        type="button"
        title="Highlight and add note"
        aria-label="Highlight and attach note"
        onClick={() => onHighlight(activeColor, true)}
        className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Note</span>
      </button>

      {/* Copy Selected Quote */}
      <button
        type="button"
        title="Copy quote"
        aria-label="Copy selected text"
        onClick={() => onCopyText(draft.quoteText)}
        className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}