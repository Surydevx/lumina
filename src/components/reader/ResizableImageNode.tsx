/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState } from 'react';
import { MessageSquareText, Move, Trash2 } from 'lucide-react';
import { resolveBlobUrl } from '@/lib/pdf/blobUrlCache';
import {
  computeDraggedImageRect,
  computeResizedImageRect,
  type ResizeCorner,
} from '@/lib/pdf/imageGeometry';
import { cn } from '@/lib/utils';
import type { AnnotationRecord, NormalizedRect } from '@/types/domain';

interface ResizableImageNodeProps {
  documentId: string;
  annotation: AnnotationRecord;
  pageWidth: number;
  pageHeight: number;
  isSelected: boolean;
  interactive: boolean;
  onSelect: (id: string) => void;
  onCommitRect: (id: string, nextRect: NormalizedRect) => void;
  onOpenNoteDrawer: (id: string) => void;
  onDelete: (id: string) => void;
}

const CORNERS: ReadonlyArray<{
  corner: ResizeCorner;
  className: string;
  label: string;
}> = [
  { corner: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize', label: 'Resize top-left' },
  { corner: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize', label: 'Resize top-right' },
  { corner: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize', label: 'Resize bottom-left' },
  { corner: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize', label: 'Resize bottom-right' },
];

export function ResizableImageNode({
  documentId,
  annotation,
  pageWidth,
  pageHeight,
  isSelected,
  interactive,
  onSelect,
  onCommitRect,
  onOpenNoteDrawer,
  onDelete,
}: ResizableImageNodeProps) {
  const payload = annotation.payload;
  const localBlobKey = payload.kind === 'image' ? payload.localBlobKey : null;
  const r2Key = payload.kind === 'image' ? payload.r2Key : null;
  const committedRect = payload.kind === 'image' ? payload.rect : null;
  const imageAspectRatio = payload.kind === 'image' ? payload.aspectRatio : 1;

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [draftRect, setDraftRect] = useState<NormalizedRect | null>(null);
  const draftRectRef = useRef<NormalizedRect | null>(null);

  const interactionRef = useRef<
    | {
        mode: 'drag';
        startX: number;
        startY: number;
        initialRect: NormalizedRect;
      }
    | {
        mode: 'resize';
        corner: ResizeCorner;
        startX: number;
        startY: number;
        initialRect: NormalizedRect;
      }
    | null
  >(null);

  useEffect(() => {
    if (!localBlobKey) return;
    let active = true;
    void resolveBlobUrl(localBlobKey, {
      documentId,
      r2Key,
      kind: 'image',
    }).then((url) => {
      if (active) setImageUrl(url);
    });
    return () => {
      active = false;
    };
  }, [documentId, localBlobKey, r2Key]);

  if (!committedRect || payload.kind !== 'image') {
    return null;
  }

  const activeRect = draftRect ?? committedRect;
  const pageAspectRatio = pageWidth / Math.max(1, pageHeight);

  const handleStartDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.stopPropagation();
    event.preventDefault();
    onSelect(annotation.id);

    event.currentTarget.setPointerCapture(event.pointerId);
    interactionRef.current = {
      mode: 'drag',
      startX: event.clientX,
      startY: event.clientY,
      initialRect: activeRect,
    };
  };

  const handleStartResize = (
    corner: ResizeCorner,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (!interactive) return;
    event.stopPropagation();
    event.preventDefault();
    onSelect(annotation.id);

    event.currentTarget.setPointerCapture(event.pointerId);
    interactionRef.current = {
      mode: 'resize',
      corner,
      startX: event.clientX,
      startY: event.clientY,
      initialRect: activeRect,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const active = interactionRef.current;
    if (!active) return;
    event.stopPropagation();

    const deltaNormX = (event.clientX - active.startX) / Math.max(1, pageWidth);
    const deltaNormY = (event.clientY - active.startY) / Math.max(1, pageHeight);

    const nextRect =
      active.mode === 'drag'
        ? computeDraggedImageRect(active.initialRect, deltaNormX, deltaNormY)
        : computeResizedImageRect({
            initial: active.initialRect,
            corner: active.corner,
            deltaNormX,
            deltaNormY,
            imageAspectRatio,
            pageAspectRatio,
          });

    draftRectRef.current = nextRect;
    setDraftRect(nextRect);
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    if (!interactionRef.current) return;
    event.stopPropagation();
    interactionRef.current = null;

    const finalRect = draftRectRef.current;
    draftRectRef.current = null;
    setDraftRect(null);

    if (finalRect) {
      onCommitRect(annotation.id, finalRect);
    }
  };

  return (
    <div
      data-annotation-id={annotation.id}
      data-annotation-type="image"
      data-selected={isSelected ? 'true' : 'false'}
      onPointerDown={handleStartDrag}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onClick={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect(annotation.id);
      }}
      style={{
        left: `${activeRect.x * 100}%`,
        top: `${activeRect.y * 100}%`,
        width: `${activeRect.width * 100}%`,
        height: `${activeRect.height * 100}%`,
      }}
      className={cn(
        'group absolute select-none rounded-[4px] transition-shadow',
        interactive ? 'pointer-events-auto cursor-grab active:cursor-grabbing' : 'pointer-events-none',
        isSelected
          ? 'ring-2 ring-sky-400 shadow-[0_10px_30px_rgba(0,0,0,0.45)]'
          : 'hover:ring-1 hover:ring-sky-400/60',
      )}
    >
      {/* Image renders strictly OUTSIDE the OLED canvas filter so colors stay 100% true */}
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={payload.alt ?? 'Pasted study image'}
          draggable={false}
          className="h-full w-full rounded-[3px] object-fill"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-[3px] border border-zinc-700 bg-zinc-900/90 font-mono text-[10px] text-zinc-400">
          Loading image…
        </div>
      )}

      {/* Selected Image Mini Controls */}
      {isSelected && interactive && (
        <>
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute -top-9 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/95 px-1.5 py-1 text-zinc-100 shadow-lg backdrop-blur-md"
          >
            <span className="flex items-center gap-1 px-1 font-mono text-[10px] text-zinc-400">
              <Move className="h-3 w-3" />
              Drag
            </span>
            <span className="h-3.5 w-[1px] bg-zinc-800" />
            <button
              type="button"
              title="Open note in Margin Drawer"
              aria-label="Edit image note"
              onClick={() => onOpenNoteDrawer(annotation.id)}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Delete image (Del)"
              aria-label="Delete image annotation"
              onClick={() => onDelete(annotation.id)}
              className="flex h-6 w-6 items-center justify-center rounded text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 4 Aspect-Ratio-Locked Corner Resize Handles */}
          {CORNERS.map(({ corner, className, label }) => (
            <button
              key={corner}
              type="button"
              aria-label={label}
              data-resize-handle={corner}
              onPointerDown={(e) => handleStartResize(corner, e)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'absolute z-50 h-3 w-3 rounded-full border border-zinc-950 bg-sky-400 shadow-sm transition-transform hover:scale-125',
                className,
              )}
            />
          ))}
        </>
      )}
    </div>
  );
}