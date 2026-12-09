'use client';

import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { hexToRgba } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type { AnnotationRecord, ThemeMode } from '@/types/domain';

const EMPTY_IDS: readonly string[] = [];

export interface HighlightLayerProps {
  pageNumber: number;
  themeMode: ThemeMode;
  selectedAnnotationId: string | null;
  interactive: boolean;
  onSelectAnnotation: (annotationId: string) => void;
  /** Optional override for isolated unit/component tests */
  annotationsOverride?: readonly AnnotationRecord[];
}

export const HighlightLayer = memo(function HighlightLayer({
  pageNumber,
  themeMode,
  selectedAnnotationId,
  interactive,
  onSelectAnnotation,
  annotationsOverride,
}: HighlightLayerProps) {
  const storeHighlights = useAnnotationsStore(
    useShallow((state) => {
      const ids = state.byPage[pageNumber] ?? EMPTY_IDS;
      const list: AnnotationRecord[] = [];
      for (const id of ids) {
        const rec = state.byId[id];
        if (rec && rec.deletedAt === null && rec.payload.kind === 'highlight') {
          list.push(rec);
        }
      }
      return list;
    }),
  );

  const highlights = annotationsOverride ?? storeHighlights;

  if (highlights.length === 0) {
    return null;
  }

  const isDark = themeMode === 'dark';
  const fillAlpha = isDark ? 0.34 : 0.38;

  return (
    <div
      data-testid={`highlight-layer-page-${pageNumber}`}
      className={cn(
        'pointer-events-none absolute inset-0',
        isDark ? 'mix-blend-screen' : 'mix-blend-multiply',
      )}
    >
      {highlights.map((annotation) => {
        if (annotation.payload.kind !== 'highlight') return null;
        const isSelected = annotation.id === selectedAnnotationId;
        const bgColor = hexToRgba(annotation.color, fillAlpha);
        const outlineColor = hexToRgba(annotation.color, isDark ? 0.95 : 0.9);

        return (
          <div
            key={annotation.id}
            data-annotation-id={annotation.id}
            data-annotation-color={annotation.color}
            data-selected={isSelected ? 'true' : 'false'}
            className="pointer-events-none absolute inset-0"
          >
            {annotation.payload.rects.map((rect, rectIdx) => (
              <div
                key={`${annotation.id}-rect-${rectIdx}`}
                data-highlight-rect={annotation.id}
                role="button"
                tabIndex={-1}
                aria-label={`Highlight ${annotation.color}`}
                onClick={(event) => {
                  if (!interactive) return;
                  event.stopPropagation();
                  onSelectAnnotation(annotation.id);
                }}
                style={{
                  left: `${rect.x * 100}%`,
                  top: `${rect.y * 100}%`,
                  width: `${rect.width * 100}%`,
                  height: `${rect.height * 100}%`,
                  backgroundColor: bgColor,
                  boxShadow: isSelected
                    ? `0 0 0 1.5px ${outlineColor}`
                    : undefined,
                }}
                className={cn(
                  'absolute rounded-[2px] transition-shadow duration-100',
                  interactive
                    ? 'pointer-events-auto cursor-pointer'
                    : 'pointer-events-none',
                )}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
});