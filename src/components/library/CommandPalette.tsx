'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Command } from 'cmdk';
import {
  FileText,
  Highlighter,
  MessageSquareText,
  Search,
  Tag,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { getLuminaDb } from '@/lib/db/dexie';
import type { AnnotationRecord, DocumentRecord } from '@/types/domain';

interface CommandPaletteProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function CommandPalette({
  open: controlledOpen,
  onOpenChange,
}: CommandPaletteProps) {
  const router = useRouter();
  const [internalOpen, setInternalOpen] = useState(false);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);

  const isOpen = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  // Global Cmd/Ctrl + K shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setInternalOpen((prev) => {
          const next = !prev;
          onOpenChange?.(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange]);

  // Index local Dexie documents + searchable highlight quotes & margin notes on open
  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    async function loadIndex() {
      const db = getLuminaDb();
      const [docs, anns] = await Promise.all([
        db.documents.orderBy('updatedAt').reverse().toArray(),
        db.annotations.toArray(),
      ]);

      if (!active) return;
      setDocuments(docs);
      setAnnotations(
        anns.filter(
          (a) =>
            a.deletedAt === null &&
            (Boolean(a.quoteText?.trim()) || Boolean(a.noteMarkdown?.trim())),
        ),
      );
    }

    void loadIndex();
    return () => {
      active = false;
    };
  }, [isOpen]);

  const docTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of documents) {
      map.set(d.id, d.title);
    }
    return map;
  }, [documents]);

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent aria-label="Global Search Command Palette" className="p-0">
        <DialogTitle className="sr-only">
          Search Lumina Library and Annotations
        </DialogTitle>
        <DialogDescription className="sr-only">
          Search document titles, tags, highlight quotes, and margin notes.
        </DialogDescription>

        <Command className="flex w-full flex-col">
          <div className="flex items-center border-b border-zinc-800 px-3.5">
            <Search className="mr-2.5 h-4 w-4 shrink-0 text-zinc-500" />
            <Command.Input
              autoFocus
              placeholder="Search PDF titles, #tags, highlight quotes, or notes…"
              className="h-12 w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
            <kbd className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
              ESC
            </kbd>
          </div>

          <Command.List className="max-h-[56vh] overflow-y-auto p-2">
            <Command.Empty className="py-10 text-center text-xs text-zinc-500">
              No matching documents, tags, or highlights found.
            </Command.Empty>

            {documents.length > 0 && (
              <Command.Group
                heading="Library Documents"
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-zinc-500"
              >
                {documents.map((doc) => (
                  <Command.Item
                    key={doc.id}
                    value={`${doc.title} ${doc.fileName} ${doc.tags.map((t) => `#${t}`).join(' ')}`}
                    onSelect={() => {
                      setOpen(false);
                      router.push(`/reader/${doc.id}`);
                    }}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-sm text-zinc-200 aria-selected:bg-zinc-800/80 aria-selected:text-white"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{doc.title}</p>
                        {doc.tags.length > 0 && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
                            <Tag className="h-2.5 w-2.5" />
                            {doc.tags.map((tag) => (
                              <span key={tag}>#{tag}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                      {doc.pageCount}p
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {annotations.length > 0 && (
              <Command.Group
                heading="Highlights & Margin Notes"
                className="mt-2 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-zinc-500"
              >
                {annotations.map((ann) => {
                  const docTitle =
                    docTitleMap.get(ann.documentId) ?? 'Document';
                  const snippet =
                    ann.quoteText?.trim() || ann.noteMarkdown?.trim() || '';
                  return (
                    <Command.Item
                      key={ann.id}
                      value={`${docTitle} page ${ann.pageNumber} ${ann.quoteText ?? ''} ${ann.noteMarkdown ?? ''}`}
                      onSelect={() => {
                        setOpen(false);
                        router.push(
                          `/reader/${ann.documentId}?page=${ann.pageNumber}&annotation=${ann.id}`,
                        );
                      }}
                      className="flex cursor-pointer items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-xs text-zinc-300 aria-selected:bg-zinc-800/80 aria-selected:text-white"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        {ann.type === 'highlight' ? (
                          <Highlighter
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            style={{ color: ann.color }}
                          />
                        ) : (
                          <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        )}
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-zinc-100">{snippet}</p>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
                            {docTitle} · Page {ann.pageNumber}
                          </p>
                        </div>
                      </div>
                    </Command.Item>
                  );
                })}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
