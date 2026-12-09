'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import { BookMarked, ChevronRight, Grid2X2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { OutlineNode } from '@/lib/pdf/pdfWorker';
import {
  getCanvasThemeFilterClass,
  READER_THEMES,
} from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import type { ThemeMode } from '@/types/domain';

interface LeftNavigationRailProps {
  open: boolean;
  pdfDoc: PDFDocumentProxy;
  outline: OutlineNode[];
  currentPage: number;
  themeMode: ThemeMode;
  onJumpToPage: (pageNumber: number) => void;
  onClose: () => void;
}

type RailTab = 'thumbnails' | 'toc';

const THUMBNAIL_WIDTH = 156;
const THUMBNAIL_ROW_HEIGHT = 232;

const ThumbnailItem = memo(function ThumbnailItem({
  pdfDoc,
  pageNumber,
  isActive,
  themeMode,
  onSelect,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  themeMode: ThemeMode;
  onSelect: (page: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  // Release thumbnail canvas backing store immediately on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    async function drawThumb() {
      const canvas = canvasRef.current;
      if (!canvas) return;

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const base = page.getViewport({ scale: 1 });
        const thumbScale = THUMBNAIL_WIDTH / Math.max(1, base.width);
        const viewport = page.getViewport({ scale: thumbScale });

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || cancelled) return;

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });

        await renderTask.promise;
        if (!cancelled) {
          setLoaded(true);
        }
      } catch {
        // Ignore cancelled thumbnail render tasks during fast scrolling
      }
    }

    void drawThumb();

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNumber]);

  const filterClass = getCanvasThemeFilterClass(themeMode);

  return (
    <button
      type="button"
      onClick={() => onSelect(pageNumber)}
      className={cn(
        'group flex w-full flex-col items-center gap-1.5 rounded-lg p-2 transition-colors',
        isActive
          ? 'bg-sky-500/15 ring-1 ring-sky-400/70'
          : 'hover:bg-zinc-500/10',
      )}
    >
      <div className="relative flex h-[192px] w-[156px] items-center justify-center overflow-hidden rounded border border-current/15 bg-black/10">
        <canvas
          ref={canvasRef}
          className={cn(
            'max-h-full max-w-full object-contain transition-opacity duration-150',
            filterClass,
            loaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      </div>
      <span
        className={cn(
          'font-mono text-[11px]',
          isActive ? 'font-semibold text-sky-400' : 'opacity-65',
        )}
      >
        {pageNumber}
      </span>
    </button>
  );
});

function OutlineTree({
  nodes,
  depth = 0,
  currentPage,
  onSelectPage,
}: {
  nodes: OutlineNode[];
  depth?: number;
  currentPage: number;
  onSelectPage: (page: number) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((node) => {
        const isActive = node.pageNumber === currentPage;
        return (
          <li key={node.id}>
            <button
              type="button"
              disabled={node.pageNumber === null}
              onClick={() => {
                if (node.pageNumber !== null) {
                  onSelectPage(node.pageNumber);
                }
              }}
              style={{ paddingLeft: `${depth * 14 + 10}px` }}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-md py-1.5 pr-2.5 text-left text-xs transition-colors',
                isActive
                  ? 'bg-sky-500/15 font-medium text-sky-400'
                  : 'hover:bg-zinc-500/10 disabled:opacity-45',
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <ChevronRight className="h-3 w-3 shrink-0 opacity-45" />
                <span className="truncate">{node.title}</span>
              </span>
              {node.pageNumber !== null && (
                <span className="shrink-0 font-mono text-[10px] opacity-60">
                  {node.pageNumber}
                </span>
              )}
            </button>
            {node.children.length > 0 && (
              <OutlineTree
                nodes={node.children}
                depth={depth + 1}
                currentPage={currentPage}
                onSelectPage={onSelectPage}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function LeftNavigationRail({
  open,
  pdfDoc,
  outline,
  currentPage,
  themeMode,
  onJumpToPage,
  onClose,
}: LeftNavigationRailProps) {
  const [activeTab, setActiveTab] = useState<RailTab>(
    outline.length > 0 ? 'toc' : 'thumbnails',
  );
  const thumbScrollRef = useRef<HTMLDivElement | null>(null);
  const theme = READER_THEMES[themeMode];

  const thumbVirtualizer = useVirtualizer({
    count: pdfDoc.numPages,
    getScrollElement: () => thumbScrollRef.current,
    estimateSize: () => THUMBNAIL_ROW_HEIGHT,
    overscan: 3,
  });

  if (!open) return null;

  return (
    <aside
      aria-label="Document Navigation"
      className={cn(
        'fixed inset-y-12 left-0 z-40 flex w-64 shrink-0 flex-col border-r shadow-2xl transition-colors animate-in slide-in-from-left-4 duration-200 md:static md:inset-auto md:z-30 md:h-full md:shadow-none md:animate-none',
        theme.rail,
      )}
    >
      <div className="flex items-center justify-between border-b border-current/10 px-3 py-2.5">
        <div className="flex items-center gap-1 rounded-md border border-current/10 p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('thumbnails')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors',
              activeTab === 'thumbnails'
                ? theme.toolbarActiveButton
                : theme.toolbarButton,
            )}
          >
            <Grid2X2 className="h-3.5 w-3.5" />
            Pages
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('toc')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors',
              activeTab === 'toc'
                ? theme.toolbarActiveButton
                : theme.toolbarButton,
            )}
          >
            <BookMarked className="h-3.5 w-3.5" />
            Outline
          </button>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="h-7 w-7 opacity-70 hover:opacity-100"
          aria-label="Close navigation sidebar"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {activeTab === 'toc' ? (
        <div className="flex-1 overflow-y-auto p-2.5">
          {outline.length > 0 ? (
            <OutlineTree
              nodes={outline}
              currentPage={currentPage}
              onSelectPage={onJumpToPage}
            />
          ) : (
            <div
              className={cn(
                'flex h-full flex-col items-center justify-center px-4 text-center text-xs',
                theme.railMutedText,
              )}
            >
              <BookMarked className="mb-2 h-5 w-5 opacity-50" />
              <p>This PDF does not contain an embedded Table of Contents.</p>
              <button
                type="button"
                onClick={() => setActiveTab('thumbnails')}
                className="mt-2 underline underline-offset-4 opacity-90 hover:opacity-100"
              >
                Switch to Page Thumbnails
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          ref={thumbScrollRef}
          className="flex-1 overflow-y-auto px-3 py-2"
        >
          <div
            className="relative w-full"
            style={{ height: `${thumbVirtualizer.getTotalSize()}px` }}
          >
            {thumbVirtualizer.getVirtualItems().map((row) => {
              const pageNumber = row.index + 1;
              return (
                <div
                  key={row.key}
                  className="absolute left-0 top-0 w-full"
                  style={{
                    height: `${row.size}px`,
                    transform: `translateY(${row.start}px)`,
                  }}
                >
                  <ThumbnailItem
                    pdfDoc={pdfDoc}
                    pageNumber={pageNumber}
                    isActive={pageNumber === currentPage}
                    themeMode={themeMode}
                    onSelect={onJumpToPage}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}