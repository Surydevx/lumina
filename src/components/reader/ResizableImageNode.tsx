/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState } from 'react';
import { MessageSquareText, Trash2 } from 'lucide-react';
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
  { corner: 'nw', className: '-left-2.5 -top-2.5 cursor-nwse-resize sm:-left-1.5 sm:-top-1.5', label: 'Resize top-left' },
  { corner: 'ne', className: '-right-2.5 -top-2.5 cursor-nesw-resize sm:-right-1.5 sm:-top-1.5', label: 'Resize top-right' },
  { corner: 'sw', className: '-bottom-2.5 -left-2.5 cursor-nesw-resize sm:-bottom-1.5 sm:-left-1.5', label: 'Resize bottom-left' },
  { corner: 'se', className: '-bottom-2.5 -right-2.5 cursor-nwse-resize sm:-bottom-1.5 sm:-right-1.5', label: 'Resize bottom-right' },
];

const CORNER_ORIGIN: Record<ResizeCorner, string> = {
  nw: '100% 100%',
  ne: '0% 100%',
  sw: '100% 0%',
  se: '0% 0%',
};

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
  const pageAspectRatio = pageWidth / Math.max(1, pageHeight);

  const nodeRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingRectRef = useRef<NormalizedRect | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);

  const interactionRef = useRef<
    | {
        mode: 'drag';
        pointerId: number;
        startX: number;
        startY: number;
        initialRect: NormalizedRect;
      }
    | {
        mode: 'resize';
        pointerId: number;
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

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Window-level tracking guarantees dragging the image body or corner handles
  // never drops even if the cursor leaves the node bounds.
  useEffect(() => {
    const onWindowMove = (event: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || event.pointerId !== active.pointerId) return;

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

      pendingRectRef.current = nextRect;

      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        const el = nodeRef.current;
        const rect = pendingRectRef.current;
        const curr = interactionRef.current;
        if (!el || !rect || !curr) return;

        if (curr.mode === 'drag') {
          const dxPx = (rect.x - curr.initialRect.x) * pageWidth;
          const dyPx = (rect.y - curr.initialRect.y) * pageHeight;
          el.style.transform = `translate3d(${dxPx.toFixed(1)}px, ${dyPx.toFixed(1)}px, 0)`;
        } else {
          const scale = rect.width / Math.max(0.0001, curr.initialRect.width);
          el.style.transformOrigin = CORNER_ORIGIN[curr.corner];
          el.style.transform = `scale3d(${scale.toFixed(4)}, ${scale.toFixed(4)}, 1)`;
        }
      });
    };

    const onWindowEnd = (event: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || event.pointerId !== active.pointerId) return;

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const finalRect = pendingRectRef.current;
      interactionRef.current = null;
      pendingRectRef.current = null;
      setIsResizing(false);

      const el = nodeRef.current;
      if (el) {
        el.style.transform = '';
        el.style.transformOrigin = '';
        if (finalRect) {
          el.style.left = `${finalRect.x * 100}%`;
          el.style.top = `${finalRect.y * 100}%`;
          el.style.width = `${finalRect.width * 100}%`;
          el.style.height = `${finalRect.height * 100}%`;
        }
      }

      if (finalRect) {
        onCommitRect(annotation.id, finalRect);
      }
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowEnd);
    window.addEventListener('pointercancel', onWindowEnd);
    return () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowEnd);
      window.removeEventListener('pointercancel', onWindowEnd);
    };
  }, [annotation.id, imageAspectRatio, onCommitRect, pageAspectRatio, pageHeight, pageWidth]);

  if (!committedRect || payload.kind !== 'image') {
    return null;
  }

  const handleStartDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (!interactive || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    // On phones/tablets, let 1-finger scroll pass right over unselected images (tap first to select!)
    if (event.pointerType === 'touch' && !isSelected) {
      return;
    }

    event.stopPropagation();
    event.preventDefault();
    onSelect(annotation.id);

    interactionRef.current = {
      mode: 'drag',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      initialRect: committedRect,
    };
    pendingRectRef.current = null;
  };

  const handleStartResize = (
    corner: ResizeCorner,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (!interactive || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    event.stopPropagation();
    event.preventDefault();
    onSelect(annotation.id);
    setIsResizing(true);

    interactionRef.current = {
      mode: 'resize',
      pointerId: event.pointerId,
      corner,
      startX: event.clientX,
      startY: event.clientY,
      initialRect: committedRect,
    };
    pendingRectRef.current = null;
  };

  return (
    <div
      ref={nodeRef}
      data-annotation-id={annotation.id}
      data-annotation-type="image"
      data-selected={isSelected ? 'true' : 'false'}
      onPointerDown={handleStartDrag}
      onClick={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect(annotation.id);
      }}
      style={{
        left: `${committedRect.x * 100}%`,
        top: `${committedRect.y * 100}%`,
        width: `${committedRect.width * 100}%`,
        height: `${committedRect.height * 100}%`,
        willChange: 'transform',
      }}
      className={cn(
        'group absolute select-none rounded-[4px]',
        isSelected ? 'touch-none' : 'touch-pan-x touch-pan-y',
        interactive
          ? 'pointer-events-auto cursor-grab active:cursor-grabbing'
          : 'pointer-events-none',
        isSelected
          ? 'ring-2 ring-sky-400'
          : 'hover:ring-1 hover:ring-sky-400/60',
      )}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={payload.alt ?? 'Pasted study image'}
          draggable={false}
          className="h-full w-full rounded-[3px] object-fill"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-[3px] border border-zinc-700 bg-zinc-900/90 font-mono text-[10px] text-zinc-400">
          Loading…
        </div>
      )}

      {isSelected && interactive && !isResizing && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute -top-10 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/95 px-1.5 py-1 text-zinc-100 shadow-lg"
        >
          <button
            type="button"
            title="Open note in Margin Drawer"
            aria-label="Edit image note"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onOpenNoteDrawer(annotation.id)}
            className="flex h-6 w-6 items-center justify-center rounded text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <MessageSquareText className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Delete image (Del)"
            aria-label="Delete image annotation"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onDelete(annotation.id)}
            className="flex h-6 w-6 items-center justify-center rounded text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isSelected &&
        interactive &&
        CORNERS.map(({ corner, className, label }) => (
          <button
            key={corner}
            type="button"
            aria-label={label}
            data-resize-handle={corner}
            onPointerDown={(e) => handleStartResize(corner, e)}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'absolute z-50 h-5 w-5 touch-none rounded-full border-2 border-zinc-950 bg-sky-400 shadow-md transition-transform hover:scale-125 sm:h-3.5 sm:w-3.5 sm:border',
              className,
            )}
          />
        ))}
    </div>
  );
}