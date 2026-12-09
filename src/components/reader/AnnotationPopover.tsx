'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  MessageSquareText,
  Palette,
  Trash2,
  X,
} from 'lucide-react';
import { getPopoverAnchorRect } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import { HIGHLIGHT_SWATCHES, type AnnotationRecord } from '@/types/domain';

interface AnnotationPopoverProps {
  annotation: AnnotationRecord;
  initiallyOpenNote?: boolean;
  onRecolor: (id: string, hex: string) => void;
  onSaveNote: (id: string, markdown: string | null) => void;
  onDelete: (id: string) => void;
  onCopyQuote: (text: string) => void;
  onClose: () => void;
}

export function AnnotationPopover({
  annotation,
  initiallyOpenNote = false,
  onRecolor,
  onSaveNote,
  onDelete,
  onCopyQuote,
  onClose,
}: AnnotationPopoverProps) {
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(
    initiallyOpenNote || Boolean(annotation.noteMarkdown),
  );
  const [noteDraft, setNoteDraft] = useState(annotation.noteMarkdown ?? '');

  useEffect(() => {
    setNoteDraft(annotation.noteMarkdown ?? '');
    if (initiallyOpenNote) {
      setNoteOpen(true);
    }
  }, [annotation.id, annotation.noteMarkdown, initiallyOpenNote]);

  if (annotation.payload.kind !== 'highlight') {
    return null;
  }

  const anchor = getPopoverAnchorRect(annotation.payload.rects);
  const centerXPercent = Math.min(
    84,
    Math.max(16, (anchor.x + anchor.width / 2) * 100),
  );
  const placeBelow = anchor.y < 0.16;
  const topPercent = placeBelow
    ? Math.min(90, (anchor.y + anchor.height) * 100)
    : Math.max(4, anchor.y * 100);

  const commitNote = () => {
    const trimmed = noteDraft.trim();
    onSaveNote(annotation.id, trimmed.length > 0 ? noteDraft : null);
    setNoteOpen(false);
  };

  return (
    <div
      data-testid="annotation-popover"
      data-target-annotation-id={annotation.id}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        left: `${centerXPercent}%`,
        top: `${topPercent}%`,
      }}
      className={cn(
        'pointer-events-auto absolute z-50 flex -translate-x-1/2 flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-950/95 p-2 text-zinc-100 shadow-[0_14px_40px_rgba(0,0,0,0.7)] backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-100',
        placeBelow ? 'mt-2' : '-translate-y-[calc(100%+10px)]',
      )}
    >
      {/* Top Action Row */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-center gap-1.5">
          {HIGHLIGHT_SWATCHES.map((swatch) => {
            const active =
              swatch.hex.toLowerCase() === annotation.color.toLowerCase();
            return (
              <button
                key={swatch.id}
                type="button"
                title={`Change color to ${swatch.name} (${swatch.shortcut})`}
                aria-label={`Recolor highlight to ${swatch.name}`}
                onClick={() => onRecolor(annotation.id, swatch.hex)}
                style={{ backgroundColor: swatch.hex }}
                className={cn(
                  'h-5 w-5 rounded-full border border-black/30 transition-transform hover:scale-110',
                  active && 'ring-2 ring-white ring-offset-1 ring-offset-zinc-950',
                )}
              />
            );
          })}

          <div className="relative flex items-center">
            <button
              type="button"
              title="Custom hex color"
              aria-label="Recolor highlight with custom hex"
              onClick={() => colorInputRef.current?.click()}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white"
            >
              <Palette className="h-3 w-3" />
            </button>
            <input
              ref={colorInputRef}
              type="color"
              value={annotation.color}
              aria-label="Custom annotation color input"
              onChange={(e) => onRecolor(annotation.id, e.target.value)}
              className="sr-only"
            />
          </div>
        </div>

        <span className="mx-0.5 h-4 w-[1px] bg-zinc-800" />

        <button
          type="button"
          title="Add or edit margin note"
          aria-label="Edit highlight note"
          onClick={() => setNoteOpen((prev) => !prev)}
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
            noteOpen || annotation.noteMarkdown
              ? 'bg-sky-500/20 text-sky-300'
              : 'text-zinc-300 hover:bg-zinc-800 hover:text-zinc-50',
          )}
        >
          <MessageSquareText className="h-3.5 w-3.5" />
        </button>

        {annotation.quoteText && (
          <button
            type="button"
            title="Copy quote"
            aria-label="Copy highlighted quote"
            onClick={() => onCopyQuote(annotation.quoteText ?? '')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          title="Delete this highlight only (Del)"
          aria-label="Delete highlight"
          onClick={() => onDelete(annotation.id)}
          className="flex h-6 w-6 items-center justify-center rounded-md text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          title="Close popover (Esc)"
          aria-label="Close highlight popover"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Inline Quick Markdown / LaTeX Note Editor */}
      {noteOpen && (
        <div className="flex w-64 flex-col gap-1.5 border-t border-zinc-800 pt-2">
          <textarea
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                commitNote();
              }
            }}
            placeholder="Write a Markdown / $LaTeX$ note… (Cmd/Ctrl+Enter to save)"
            className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500/60 focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] text-zinc-500">
              #{annotation.id.slice(0, 6)}
            </span>
            <button
              type="button"
              onClick={commitNote}
              className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-950 transition-colors hover:bg-zinc-200"
            >
              <Check className="h-3 w-3" />
              Save Note
            </button>
          </div>
        </div>
      )}
    </div>
  );
}