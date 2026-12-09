'use client';

import { memo, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  appendSamplePoint,
  buildInkSvgPath,
  findHitInkStrokeIds,
} from '@/lib/pdf/inkGeometry';
import { clientPointToNormalized } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type { AnnotationRecord, InkPoint, ReaderTool } from '@/types/domain';

const EMPTY_IDS: readonly string[] = [];

interface InkLayerProps {
  documentId: string;
  userId: string;
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  activeTool: ReaderTool;
  activeInkColor: string;
  activeInkWidth: number;
}

export const InkLayer = memo(function InkLayer({
  documentId,
  userId,
  pageNumber,
  pageWidth,
  pageHeight,
  activeTool,
  activeInkColor,
  activeInkWidth,
}: InkLayerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const isDrawingRef = useRef(false);
  const isErasingRef = useRef(false);
  const livePointsRef = useRef<InkPoint[]>([]);
  const [livePoints, setLivePoints] = useState<InkPoint[]>([]);

  const strokes = useAnnotationsStore(
    useShallow((state) => {
      const ids = state.byPage[pageNumber] ?? EMPTY_IDS;
      const list: AnnotationRecord[] = [];
      for (const id of ids) {
        const rec = state.byId[id];
        if (rec && rec.deletedAt === null && rec.payload.kind === 'ink') {
          list.push(rec);
        }
      }
      return list;
    }),
  );

  const createAnnotation = useAnnotationsStore((s) => s.createAnnotation);
  const softDeleteAnnotation = useAnnotationsStore(
    (s) => s.softDeleteAnnotation,
  );

  const isPen = activeTool === 'pen';
  const isEraser = activeTool === 'eraser';
  const capturePointer = isPen || isEraser;

  const renderedStrokes = useMemo(
    () =>
      strokes.map((stroke) => {
        if (stroke.payload.kind !== 'ink') return null;
        const d = buildInkSvgPath({
          points: stroke.payload.points,
          strokeWidthNorm: stroke.payload.strokeWidth,
          surfaceWidth: pageWidth,
          surfaceHeight: pageHeight,
        });
        return {
          id: stroke.id,
          color: stroke.color,
          opacity: stroke.payload.opacity,
          d,
        };
      }),
    [pageHeight, pageWidth, strokes],
  );

  const livePath = useMemo(() => {
    if (livePoints.length === 0) return '';
    return buildInkSvgPath({
      points: livePoints,
      strokeWidthNorm: activeInkWidth,
      surfaceWidth: pageWidth,
      surfaceHeight: pageHeight,
    });
  }, [activeInkWidth, livePoints, pageHeight, pageWidth]);

  const eraseAtClientPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const norm = clientPointToNormalized(
      clientX,
      clientY,
      svg.getBoundingClientRect(),
    );
    if (!norm) return;

    const hitIds = findHitInkStrokeIds(norm, strokes);
    for (const id of hitIds) {
      softDeleteAnnotation(id);
    }
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!capturePointer || event.button !== 0) return;
    const svg = svgRef.current;
    if (!svg) return;

    event.stopPropagation();
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);

    if (isEraser) {
      isErasingRef.current = true;
      eraseAtClientPoint(event.clientX, event.clientY);
      return;
    }

    const norm = clientPointToNormalized(
      event.clientX,
      event.clientY,
      svg.getBoundingClientRect(),
    );
    if (!norm) return;

    isDrawingRef.current = true;
    const pressure = event.pressure > 0 ? event.pressure : 0.5;
    const initial: InkPoint[] = [[norm.x, norm.y, pressure]];
    livePointsRef.current = initial;
    setLivePoints(initial);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!capturePointer) return;
    const svg = svgRef.current;
    if (!svg) return;

    if (isErasingRef.current) {
      event.stopPropagation();
      eraseAtClientPoint(event.clientX, event.clientY);
      return;
    }

    if (!isDrawingRef.current) return;
    event.stopPropagation();

    const rect = svg.getBoundingClientRect();
    const nativeEvt = event.nativeEvent;
    const coalesced =
      typeof nativeEvt.getCoalescedEvents === 'function'
        ? nativeEvt.getCoalescedEvents()
        : [nativeEvt];
    const eventsToProcess = coalesced.length > 0 ? coalesced : [nativeEvt];

    let nextPoints = livePointsRef.current;
    for (const ptEvt of eventsToProcess) {
      const norm = clientPointToNormalized(ptEvt.clientX, ptEvt.clientY, rect);
      if (!norm) continue;
      const pressure = ptEvt.pressure > 0 ? ptEvt.pressure : 0.5;
      nextPoints = appendSamplePoint(nextPoints, [norm.x, norm.y, pressure]);
    }

    if (nextPoints !== livePointsRef.current) {
      livePointsRef.current = nextPoints;
      setLivePoints(nextPoints);
    }
  };

  const finishStroke = (event: React.PointerEvent<SVGSVGElement>) => {
    if (isErasingRef.current) {
      event.stopPropagation();
      isErasingRef.current = false;
      return;
    }

    if (!isDrawingRef.current) return;
    event.stopPropagation();
    isDrawingRef.current = false;

    const committedPoints = livePointsRef.current;
    livePointsRef.current = [];
    setLivePoints([]);

    if (committedPoints.length === 0) return;

    createAnnotation({
      documentId,
      userId,
      pageNumber,
      type: 'ink',
      color: activeInkColor,
      payload: {
        kind: 'ink',
        points: committedPoints,
        strokeWidth: activeInkWidth,
        opacity: 0.92,
      },
    });
  };

  return (
    <svg
      ref={svgRef}
      data-testid={`ink-layer-page-${pageNumber}`}
      viewBox={`0 0 ${Math.max(1, pageWidth)} ${Math.max(1, pageHeight)}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      className={cn(
        'absolute inset-0 h-full w-full touch-none select-none',
        capturePointer ? 'pointer-events-auto' : 'pointer-events-none',
        isPen && 'cursor-crosshair',
        isEraser && 'cursor-cell',
      )}
    >
      {renderedStrokes.map((stroke) =>
        stroke && stroke.d ? (
          <path
            key={stroke.id}
            data-annotation-id={stroke.id}
            data-annotation-type="ink"
            d={stroke.d}
            fill={stroke.color}
            fillOpacity={stroke.opacity}
          />
        ) : null,
      )}

      {livePath ? (
        <path
          d={livePath}
          fill={activeInkColor}
          fillOpacity={0.92}
        />
      ) : null}
    </svg>
  );
});
