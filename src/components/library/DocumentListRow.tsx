/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { resolveBlobUrl } from '@/lib/pdf/blobUrlCache';
import { formatBytes } from '@/lib/utils';
import type { DocumentRecord, ReadingStateRecord } from '@/types/domain';

interface DocumentListRowProps {
  doc: DocumentRecord;
  readingState?: ReadingStateRecord;
  onSelectTag: (tag: string) => void;
  onDelete: (doc: DocumentRecord) => void;
}

export function DocumentListRow({
  doc,
  readingState,
  onSelectTag,
  onDelete,
}: DocumentListRowProps) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const key = doc.localThumbnailBlobKey;
    if (!key) return;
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

  return (
    <div className="group flex items-center justify-between gap-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5 transition-colors hover:border-zinc-700 hover:bg-zinc-900/50">
      <Link
        href={`/reader/${doc.id}`}
        className="flex min-w-0 flex-1 items-center gap-3.5"
      >
        <div className="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-zinc-800 bg-zinc-900">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={`${doc.title} preview`}
              className="h-full w-full object-cover object-top"
            />
          ) : (
            <FileText className="h-4 w-4 text-zinc-500" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-zinc-100">
            {doc.title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
            <span>
              Page {currentPage} / {doc.pageCount || '–'}
            </span>
            <span>·</span>
            <span>{formatBytes(doc.fileSize)}</span>
          </div>
        </div>
      </Link>

      {/* Tags */}
      <div className="hidden items-center gap-1.5 md:flex">
        {doc.tags.slice(0, 3).map((tag) => (
          <Badge
            key={tag}
            variant="secondary"
            className="cursor-pointer bg-zinc-900 text-[10px] text-zinc-300 hover:bg-zinc-800"
            onClick={() => onSelectTag(tag)}
          >
            #{tag}
          </Badge>
        ))}
      </div>

      {/* Progress Bar */}
      <div className="hidden w-28 items-center gap-2 sm:flex">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-sky-400"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <span className="w-8 text-right font-mono text-[10px] text-zinc-400">
          {progressPct}%
        </span>
      </div>

      <button
        type="button"
        title="Delete document"
        aria-label={`Delete ${doc.title}`}
        onClick={() => onDelete(doc)}
        className="rounded-md p-1.5 text-zinc-600 opacity-0 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100 focus:opacity-100"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
