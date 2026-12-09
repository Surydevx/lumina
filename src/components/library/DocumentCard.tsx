/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, Plus, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { resolveBlobUrl } from '@/lib/pdf/blobUrlCache';
import { formatBytes } from '@/lib/utils';
import type { DocumentRecord, ReadingStateRecord } from '@/types/domain';

interface DocumentCardProps {
  doc: DocumentRecord;
  readingState?: ReadingStateRecord;
  onSelectTag: (tag: string) => void;
  onUpdateTags: (docId: string, tags: string[]) => void;
  onDelete: (doc: DocumentRecord) => void;
}

export function DocumentCard({
  doc,
  readingState,
  onSelectTag,
  onUpdateTags,
  onDelete,
}: DocumentCardProps) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  useEffect(() => {
    let active = true;
    const key = doc.localThumbnailBlobKey;
    if (!key) {
      setThumbUrl(null);
      return;
    }

    void resolveBlobUrl(key, {
      documentId: doc.id,
      r2Key: doc.thumbnailR2Key,
      kind: 'thumbnail',
    }).then((url) => {
      if (active) setThumbUrl(url);
    });

    return () => {
      active = false;
    };
  }, [doc.id, doc.localThumbnailBlobKey, doc.thumbnailR2Key]);

  const currentPage = readingState?.currentPage ?? 1;
  const progressPct =
    doc.pageCount > 0
      ? Math.min(100, Math.round((currentPage / doc.pageCount) * 100))
      : 0;

  const commitNewTag = () => {
    const cleaned = tagDraft.trim().toLowerCase();
    if (cleaned) {
      onUpdateTags(doc.id, [...doc.tags, cleaned]);
    }
    setTagDraft('');
    setAddingTag(false);
  };

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-950/70 transition-colors hover:border-zinc-700">
      {/* Page-1 WebP Thumbnail Cover */}
      <Link
        href={`/reader/${doc.id}`}
        className="relative flex aspect-[4/4.6] w-full items-center justify-center overflow-hidden border-b border-zinc-800/80 bg-zinc-900/70"
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`${doc.title} page 1 preview`}
            className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-zinc-600">
            <FileText className="h-8 w-8" />
            <span className="font-mono text-[10px]">PDF</span>
          </div>
        )}

        {/* Progress Pill Overlay */}
        <span className="absolute right-2.5 top-2.5 rounded-full border border-zinc-700/80 bg-zinc-950/85 px-2 py-0.5 font-mono text-[10px] text-zinc-200 backdrop-blur-md">
          {progressPct}%
        </span>

        {/* Thin Bottom Progress Bar */}
        <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-900/90">
          <div
            className="h-full bg-sky-400 transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </Link>

      {/* Metadata & Tag Strip */}
      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/reader/${doc.id}`}
              className="line-clamp-2 text-sm font-medium text-zinc-100 hover:text-white"
            >
              {doc.title}
            </Link>
            <button
              type="button"
              title="Delete document"
              aria-label={`Delete ${doc.title}`}
              onClick={() => onDelete(doc)}
              className="shrink-0 rounded-md p-1 text-zinc-600 opacity-0 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100 focus:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-1 font-mono text-[11px] text-zinc-500">
            p.{currentPage}/{doc.pageCount || '–'} · {formatBytes(doc.fileSize)}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {doc.tags.map((tag) => (
            <Badge
              key={tag}
              variant="secondary"
              className="gap-1 bg-zinc-900 pr-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
            >
              <button
                type="button"
                onClick={() => onSelectTag(tag)}
                className="hover:text-white"
              >
                #{tag}
              </button>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() =>
                  onUpdateTags(
                    doc.id,
                    doc.tags.filter((t) => t !== tag),
                  )
                }
                className="rounded-full p-0.5 text-zinc-500 hover:text-zinc-200"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}

          {addingTag ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitNewTag();
              }}
            >
              <input
                autoFocus
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onBlur={commitNewTag}
                placeholder="tag…"
                className="h-5 w-20 rounded-full border border-zinc-700 bg-zinc-950 px-2 font-mono text-[10px] text-zinc-100 focus:border-sky-400 focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAddingTag(true)}
              className="inline-flex h-5 items-center gap-0.5 rounded-full border border-dashed border-zinc-800 px-2 font-mono text-[10px] text-zinc-500 transition-colors hover:border-zinc-600 hover:text-zinc-300"
            >
              <Plus className="h-2.5 w-2.5" />
              tag
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
