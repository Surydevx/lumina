'use client';

import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { hexToRgba } from '@/lib/pdf/normalizeCoords';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type {
  AnnotationRecord,
  TextMarkupStyle,
  ThemeMode,
} from '@/types/domain';

const EMPTY_IDS: readonly string[] = [];

export interface HighlightLayerProps {
  pageNumber: number;
  themeMode: ThemeMode;
  selectedAnnotationId: string | null;
  interactive: boolean;
  onSelectAnnotation: (annotationId: string) => void;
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

  const allMarkups = annotationsOverride ?? storeHighlights;

  if (allMarkups.length === 0) {
    return null;
  }

  const isDark = themeMode === 'dark';
  const groupOpacity = isDark ? 0.28 : 0.36;

  const filledHighlights: AnnotationRecord[] = [];
  const lineMarkups: AnnotationRecord[] = [];

  for (const ann of allMarkups) {
    if (ann.payload.kind !== 'highlight') continue;
    const style: TextMarkupStyle = ann.payload.style ?? 'highlight';
    if (style === 'highlight') {
      filledHighlights.push(ann);
    } else {
      lineMarkups.push(ann);
    }
  }

  return (
    <>
      {/* Filled Highlights: Direct canvas sibling with true screen/multiply blend */}
      {filledHighlights.length > 0 && (
        <div
          data-testid={`highlight-layer-page-${pageNumber}`}
          className={cn(
            'pointer-events-none absolute inset-0 z-20',
            isDark ? 'mix-blend-screen' : 'mix-blend-multiply',
          )}
        >
          {filledHighlights.map((annotation) => {
            if (annotation.payload.kind !== 'highlight') return null;
            const isSelected = annotation.id === selectedAnnotationId;
            const outlineColor = hexToRgba(annotation.color, 0.95);

            return (
              <div
                key={annotation.id}
                data-annotation-id={annotation.id}
                data-annotation-color={annotation.color}
                data-markup-style="highlight"
                data-selected={isSelected ? 'true' : 'false'}
                style={{ opacity: groupOpacity }}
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
                      backgroundColor: annotation.color,
                      boxShadow: isSelected
                        ? `0 0 0 2px ${outlineColor}`
                        : undefined,
                    }}
                    className={cn(
                      'absolute rounded-[2px] transition-shadow duration-150',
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
      )}

      {/* Underlines & Strikethroughs: Crisp full-vibrancy vector bars */}
      {lineMarkups.length > 0 && (
        <div
          data-testid={`line-markup-layer-page-${pageNumber}`}
          className="pointer-events-none absolute inset-0 z-[21]"
        >
          {lineMarkups.map((annotation) => {
            if (annotation.payload.kind !== 'highlight') return null;
            const style = annotation.payload.style ?? 'underline';
            const isSelected = annotation.id === selectedAnnotationId;
            const outlineColor = hexToRgba(annotation.color, 0.85);

            return (
              <div
                key={annotation.id}
                data-annotation-id={annotation.id}
                data-annotation-color={annotation.color}
                data-markup-style={style}
                data-selected={isSelected ? 'true' : 'false'}
                className="pointer-events-none absolute inset-0"
              >
                {annotation.payload.rects.map((rect, rectIdx) => (
                  <div
                    key={`${annotation.id}-line-${rectIdx}`}
                    data-highlight-rect={annotation.id}
                    role="button"
                    tabIndex={-1}
                    aria-label={`${style} ${annotation.color}`}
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
                      boxShadow: isSelected
                        ? `0 0 0 1.5px ${outlineColor}`
                        : undefined,
                    }}
                    className={cn(
                      'absolute rounded-[2px]',
                      interactive
                        ? 'pointer-events-auto cursor-pointer'
                        : 'pointer-events-none',
                    )}
                  >
                    <span
                      style={{
                        backgroundColor: annotation.color,
                        top: style === 'strikethrough' ? '52%' : undefined,
                        bottom: style === 'underline' ? '-1px' : undefined,
                      }}
                      className="pointer-events-none absolute left-0 right-0 h-[2px] rounded-full opacity-95"
                    />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
});