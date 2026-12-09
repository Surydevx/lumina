'use client';

import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ResizableImageNode } from '@/components/reader/ResizableImageNode';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type { AnnotationRecord, NormalizedRect } from '@/types/domain';

const EMPTY_IDS: readonly string[] = [];

interface ImageOverlayLayerProps {
  documentId: string;
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  selectedAnnotationId: string | null;
  interactive: boolean;
  onSelectAnnotation: (id: string | null) => void;
  onOpenNoteDrawer: (id: string) => void;
}

export const ImageOverlayLayer = memo(function ImageOverlayLayer({
  documentId,
  pageNumber,
  pageWidth,
  pageHeight,
  selectedAnnotationId,
  interactive,
  onSelectAnnotation,
  onOpenNoteDrawer,
}: ImageOverlayLayerProps) {
  const images = useAnnotationsStore(
    useShallow((state) => {
      const ids = state.byPage[pageNumber] ?? EMPTY_IDS;
      const result: AnnotationRecord[] = [];
      for (const id of ids) {
        const rec = state.byId[id];
        if (rec && rec.deletedAt === null && rec.payload.kind === 'image') {
          result.push(rec);
        }
      }
      return result;
    }),
  );

  const updateAnnotation = useAnnotationsStore((s) => s.updateAnnotation);
  const softDeleteAnnotation = useAnnotationsStore(
    (s) => s.softDeleteAnnotation,
  );

  if (images.length === 0) {
    return null;
  }

  const handleCommitRect = (id: string, nextRect: NormalizedRect) => {
    const existing = useAnnotationsStore.getState().byId[id];
    if (!existing || existing.payload.kind !== 'image') return;
    updateAnnotation(id, {
      payload: {
        ...existing.payload,
        rect: nextRect,
      },
    });
  };

  return (
    <div
      data-testid={`image-overlay-page-${pageNumber}`}
      className="pointer-events-none absolute inset-0"
    >
      {images.map((imgAnn) => (
        <ResizableImageNode
          key={imgAnn.id}
          documentId={documentId}
          annotation={imgAnn}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          isSelected={imgAnn.id === selectedAnnotationId}
          interactive={interactive}
          onSelect={(id) => onSelectAnnotation(id)}
          onCommitRect={handleCommitRect}
          onOpenNoteDrawer={onOpenNoteDrawer}
          onDelete={(id) => {
            softDeleteAnnotation(id);
            if (selectedAnnotationId === id) {
              onSelectAnnotation(null);
            }
          }}
        />
      ))}
    </div>
  );
});
