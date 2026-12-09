'use client';

import { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Eye,
  FilePlus2,
  Image as ImageIcon,
  MessageSquareText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MarkdownMathPreview } from '@/components/reader/MarkdownMathPreview';
import { READER_THEMES } from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type { AnnotationRecord, ThemeMode } from '@/types/domain';

interface MarginNotesDrawerProps {
  open: boolean;
  documentId: string;
  userId: string;
  currentPage: number;
  themeMode: ThemeMode;
  selectedAnnotationId: string | null;
  onJumpToAnnotation: (pageNumber: number, annotationId: string) => void;
  onClose: () => void;
}

type DrawerScope = 'page' | 'all';

function NoteCard({
  annotation,
  isSelected,
  onJump,
  onSaveMarkdown,
  onDelete,
}: {
  annotation: AnnotationRecord;
  isSelected: boolean;
  onJump: () => void;
  onSaveMarkdown: (markdown: string | null) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(
    annotation.type === 'note' && !annotation.noteMarkdown,
  );
  const [draft, setDraft] = useState(annotation.noteMarkdown ?? '');

  const commit = () => {
    const trimmed = draft.trim();
    onSaveMarkdown(trimmed.length > 0 ? draft : null);
    setEditing(false);
  };

  return (
    <article
      data-drawer-annotation-id={annotation.id}
      className={cn(
        'rounded-xl border border-current/12 bg-black/5 p-3 transition-colors dark:bg-zinc-900/55',
        isSelected && 'border-sky-400/70 ring-1 ring-sky-400/50',
      )}
    >
      {/* Card Header */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onJump}
          className="flex min-w-0 items-center gap-1.5 text-left font-mono text-[10px] opacity-75 hover:opacity-100"
        >
          {annotation.type === 'highlight' && (
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/25"
              style={{ backgroundColor: annotation.color }}
            />
          )}
          {annotation.type === 'image' && (
            <ImageIcon className="h-3 w-3 shrink-0 text-sky-400" />
          )}
          {annotation.type === 'note' && (
            <MessageSquareText className="h-3 w-3 shrink-0 text-amber-400" />
          )}
          <span className="truncate">
            Page {annotation.pageNumber} · {annotation.type.toUpperCase()}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title={editing ? 'Preview Markdown & LaTeX' : 'Edit Markdown & LaTeX'}
            aria-label={editing ? 'Preview note' : 'Edit note'}
            onClick={() => {
              if (!editing) {
                setDraft(annotation.noteMarkdown ?? '');
              }
              setEditing((prev) => !prev);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-md opacity-70 transition-colors hover:bg-zinc-500/15 hover:opacity-100"
          >
            {editing ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <Edit3 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            title="Delete annotation"
            aria-label="Delete annotation"
            onClick={onDelete}
            className="flex h-6 w-6 items-center justify-center rounded-md text-red-400/80 transition-colors hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Highlight Quote Context */}
      {annotation.quoteText && (
        <button
          type="button"
          onClick={onJump}
          style={{ borderLeftColor: annotation.color }}
          className="mb-2.5 block w-full border-l-2 pl-2.5 text-left text-xs italic opacity-80 hover:opacity-100"
        >
          “{annotation.quoteText}”
        </button>
      )}

      {/* Markdown + KaTeX Editor or Live Rendered Preview */}
      {editing ? (
        <div className="space-y-2">
          <textarea
            rows={4}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                commit();
              }
            }}
            placeholder="Supports **Markdown**, inline $E = mc^2$, and block $$\\int_0^1 x^2 dx$$…"
            className="w-full resize-y rounded-lg border border-current/15 bg-black/15 p-2 font-mono text-xs focus:border-sky-400/60 focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDraft((prev) => `${prev}$x^2$`)}
                className="rounded border border-current/15 px-1.5 py-0.5 font-mono text-[10px] opacity-75 hover:opacity-100"
              >
                +$math$
              </button>
              <button
                type="button"
                onClick={() =>
                  setDraft(
                    (prev) =>
                      `${prev}${prev ? '\n\n' : ''}$$\n\\sum_{i=1}^{n} x_i\n$$`,
                  )
                }
                className="rounded border border-current/15 px-1.5 py-0.5 font-mono text-[10px] opacity-75 hover:opacity-100"
              >
                +$$block$$
              </button>
            </div>

            <button
              type="button"
              onClick={commit}
              className="inline-flex items-center gap-1 rounded-md bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 transition-colors hover:bg-sky-400"
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          </div>
        </div>
      ) : annotation.noteMarkdown ? (
        <div
          onDoubleClick={() => {
            setDraft(annotation.noteMarkdown ?? '');
            setEditing(true);
          }}
          className="cursor-text"
        >
          <MarkdownMathPreview markdown={annotation.noteMarkdown} />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft('');
            setEditing(true);
          }}
          className="w-full rounded-md border border-dashed border-current/15 py-1.5 text-center text-[11px] opacity-55 transition-opacity hover:opacity-90"
        >
          + Add Markdown / LaTeX note
        </button>
      )}
    </article>
  );
}

export function MarginNotesDrawer({
  open,
  documentId,
  userId,
  currentPage,
  themeMode,
  selectedAnnotationId,
  onJumpToAnnotation,
  onClose,
}: MarginNotesDrawerProps) {
  const [scope, setScope] = useState<DrawerScope>('page');
  const byId = useAnnotationsStore((s) => s.byId);
  const createAnnotation = useAnnotationsStore((s) => s.createAnnotation);
  const updateAnnotation = useAnnotationsStore((s) => s.updateAnnotation);
  const softDeleteAnnotation = useAnnotationsStore(
    (s) => s.softDeleteAnnotation,
  );

  const { pageItems, allItems } = useMemo(() => {
    const relevant = Object.values(byId)
      .filter(
        (ann) =>
          ann.deletedAt === null &&
          (ann.type === 'highlight' ||
            ann.type === 'note' ||
            ann.type === 'image'),
      )
      .sort((a, b) => {
        if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
        return a.createdAt.localeCompare(b.createdAt);
      });

    return {
      allItems: relevant,
      pageItems: relevant.filter((a) => a.pageNumber === currentPage),
    };
  }, [byId, currentPage]);

  if (!open) return null;

  const theme = READER_THEMES[themeMode];
  const visibleItems = scope === 'page' ? pageItems : allItems;

  const handleAddPageNote = () => {
    const created = createAnnotation({
      documentId,
      userId,
      pageNumber: currentPage,
      type: 'note',
      color: '#fde047',
      noteMarkdown: '',
      payload: {
        kind: 'note',
        anchor: { x: 0.92, y: 0.08 },
      },
    });
    onJumpToAnnotation(currentPage, created.id);
  };

  return (
    <aside
      aria-label="Margin Notes Inspector"
      data-testid="margin-notes-drawer"
      className={cn(
        'fixed inset-y-12 right-0 z-40 flex w-[88vw] max-w-sm shrink-0 flex-col border-l shadow-2xl transition-colors animate-in slide-in-from-right-4 duration-200 md:static md:inset-auto md:z-30 md:h-full md:w-80 md:shadow-none md:animate-none lg:w-96',
        theme.rail,
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-current/10 px-3 py-2.5">
        <div className="flex items-center gap-1 rounded-md border border-current/10 p-0.5">
          <button
            type="button"
            onClick={() => setScope('page')}
            className={cn(
              'rounded px-2 py-1 text-xs font-medium transition-colors',
              scope === 'page'
                ? theme.toolbarActiveButton
                : theme.toolbarButton,
            )}
          >
            Page {currentPage} ({pageItems.length})
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={cn(
              'rounded px-2 py-1 text-xs font-medium transition-colors',
              scope === 'all'
                ? theme.toolbarActiveButton
                : theme.toolbarButton,
            )}
          >
            All ({allItems.length})
          </button>
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleAddPageNote}
            className="h-7 gap-1 px-2 text-xs text-inherit hover:bg-zinc-500/15"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Note
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close margin notes drawer"
            className="h-7 w-7 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Notes Stream */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3 pb-24">
        {visibleItems.length === 0 ? (
          <div
            className={cn(
              'flex h-full flex-col items-center justify-center px-4 text-center text-xs',
              theme.railMutedText,
            )}
          >
            <Sparkles className="mb-2 h-5 w-5 opacity-50" />
            <p className="font-medium">No notes or highlights on page {currentPage}</p>
            <p className="mt-1 opacity-80">
              Highlight passages, paste diagrams (Cmd/Ctrl+V), or add a Markdown +
              KaTeX note.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleAddPageNote}
              className="mt-3 h-7 text-xs"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              New Page Note
            </Button>
          </div>
        ) : (
          visibleItems.map((ann) => (
            <NoteCard
              key={ann.id}
              annotation={ann}
              isSelected={ann.id === selectedAnnotationId}
              onJump={() => onJumpToAnnotation(ann.pageNumber, ann.id)}
              onSaveMarkdown={(md) =>
                updateAnnotation(ann.id, { noteMarkdown: md })
              }
              onDelete={() => softDeleteAnnotation(ann.id)}
            />
          ))
        )}
      </div>
    </aside>
  );
}