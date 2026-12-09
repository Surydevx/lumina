'use client';

import { useRef, useState } from 'react';
import {
  clientPointToNormalized,
  hexToRgba,
} from '@/lib/pdf/normalizeCoords';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type { NormalizedPoint, NormalizedRect } from '@/types/domain';

interface AreaHighlightLayerProps {
  documentId: string;
  userId: string;
  pageNumber: number;
  active: boolean;
  activeColor: string;
  onCreated: (annotationId: string) => void;
}

export function AreaHighlightLayer({
  documentId,
  userId,
  pageNumber,
  active,
  activeColor,
  onCreated,
}: AreaHighlightLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<NormalizedPoint | null>(null);
  const [draftBox, setDraftBox] = useState<NormalizedRect | null>(null);

  const createAnnotation = useAnnotationsStore((s) => s.createAnnotation);

  if (!active) return null;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const el = layerRef.current;
    if (!el) return;

    event.stopPropagation();
    event.preventDefault();
    el.setPointerCapture(event.pointerId);

    const pt = clientPointToNormalized(
      event.clientX,
      event.clientY,
      el.getBoundingClientRect(),
    );
    if (!pt) return;

    startRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    const el = layerRef.current;
    if (!start || !el) return;

    event.stopPropagation();
    const rect = el.getBoundingClientRect();
    const normX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const normY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));

    const x = Math.min(start.x, normX);
    const y = Math.min(start.y, normY);
    const width = Math.abs(normX - start.x);
    const height = Math.abs(normY - start.y);
    setDraftBox({ x, y, width, height });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current) return;
    event.stopPropagation();
    startRef.current = null;

    const finalBox = draftBox;
    setDraftBox(null);

    if (!finalBox || finalBox.width < 0.008 || finalBox.height < 0.006) {
      return;
    }

    const created = createAnnotation({
      documentId,
      userId,
      pageNumber,
      type: 'highlight',
      color: activeColor,
      quoteText: `Formula / Area (Page ${pageNumber})`,
      payload: {
        kind: 'highlight',
        style: 'highlight',
        rects: [finalBox],
      },
    });

    onCreated(created.id);
  };

  return (
    <div
      ref={layerRef}
      data-testid={`area-highlight-layer-${pageNumber}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="pointer-events-auto absolute inset-0 z-[45] cursor-crosshair touch-none select-none"
    >
      {draftBox && draftBox.width > 0 && draftBox.height > 0 && (
        <div
          style={{
            left: `${draftBox.x * 100}%`,
            top: `${draftBox.y * 100}%`,
            width: `${draftBox.width * 100}%`,
            height: `${draftBox.height * 100}%`,
            backgroundColor: hexToRgba(activeColor, 0.28),
            borderColor: activeColor,
          }}
          className="pointer-events-none absolute rounded-[3px] border border-dashed"
        />
      )}
    </div>
  );
}