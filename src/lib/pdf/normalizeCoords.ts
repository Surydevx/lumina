import type {
  AnnotationRecord,
  NormalizedPoint,
  NormalizedRect,
} from '@/types/domain';

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PdfPointRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Small enough to preserve A3 superscripts/subscripts (^nP_r, ^nC_r) while skipping zero-size artifacts
const MIN_NORM_WIDTH = 0.0004;
const MIN_NORM_HEIGHT = 0.0018;
const MAX_SINGLE_GLYPH_HEIGHT = 0.14;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function roundNorm(value: number): number {
  return Math.round(clamp01(value) * 1_000_000) / 1_000_000;
}

/**
 * Extracts client rects strictly from intersected leaf Text nodes inside a DOM Range.
 * Prevents pdf.js `.markedContent` wrappers & empty space/br nodes from stacking duplicates.
 */
export function getLeafTextClientRects(range: Range): DOMRect[] {
  if (range.collapsed) return [];

  if (
    range.startContainer === range.endContainer &&
    range.startContainer.nodeType === Node.TEXT_NODE
  ) {
    const text = range.startContainer.nodeValue ?? '';
    const slice = text.slice(range.startOffset, range.endOffset);
    if (slice.trim().length === 0) return [];
    return Array.from(range.getClientRects());
  }

  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const rects: DOMRect[] = [];

  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && range.intersectsNode(node)) {
      const value = node.nodeValue ?? '';
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : value.length;

      if (end > start && value.slice(start, end).trim().length > 0) {
        const subRange = document.createRange();
        subRange.setStart(node, start);
        subRange.setEnd(node, end);
        for (const r of Array.from(subRange.getClientRects())) {
          if (r.width > 0.3 && r.height > 0.8) {
            rects.push(r);
          }
        }
      }
    }
    node = walker.nextNode();
  }

  return rects.length > 0 ? rects : Array.from(range.getClientRects());
}

interface LineBucket {
  top: number;
  bottom: number;
  maxHeight: number;
  rects: NormalizedRect[];
}

/**
 * Coalesces fragmented glyph/italic/math rects (^nP_r, ^nC_r, subscripts/superscripts)
 * on the SAME visual line strictly WITHIN ONE single selection event.
 *
 * Uses a font-height-relative horizontal gap so A3 multi-column documents NEVER
 * bridge across column gutters while inline math formulas coalesce cleanly!
 */
function coalesceSameLineRectsWithinSelection(
  rects: NormalizedRect[],
): NormalizedRect[] {
  if (rects.length <= 1) return rects;

  // Tallest glyphs first so base letters/operators anchor line bands before small superscripts/subscripts
  const sorted = [...rects].sort(
    (a, b) => b.height - a.height || a.y - b.y || a.x - b.x,
  );
  const lines: LineBucket[] = [];

  for (const r of sorted) {
    const rBottom = r.y + r.height;
    const rCenterY = (r.y + rBottom) / 2;

    let bestLine: LineBucket | null = null;
    let bestScore = Infinity;

    for (const line of lines) {
      const lineCenterY = (line.top + line.bottom) / 2;
      const overlapY = Math.min(line.bottom, rBottom) - Math.max(line.top, r.y);
      const minH = Math.min(line.maxHeight, r.height);
      const isSmallMathGlyph = r.height <= line.maxHeight * 0.78;

      // Normal same-line vertical overlap OR inline sub/superscript envelope (^nP_r / ^nC_r)
      const normalOverlap = overlapY >= minH * 0.38;
      const subSupEnvelope =
        isSmallMathGlyph &&
        r.y >= line.top - line.maxHeight * 0.38 &&
        rBottom <= line.bottom + line.maxHeight * 0.38;

      if (normalOverlap || subSupEnvelope) {
        const dist = Math.abs(rCenterY - lineCenterY);
        if (dist < bestScore) {
          bestScore = dist;
          bestLine = line;
        }
      }
    }

    if (bestLine) {
      bestLine.rects.push(r);
      // Only expand vertical band cautiously so stacked fractions don't merge adjacent lines
      if (r.height >= bestLine.maxHeight * 0.72) {
        bestLine.top = Math.min(bestLine.top, r.y);
        bestLine.bottom = Math.max(bestLine.bottom, rBottom);
        bestLine.maxHeight = Math.max(bestLine.maxHeight, r.height);
      }
    } else {
      lines.push({
        top: r.y,
        bottom: rBottom,
        maxHeight: r.height,
        rects: [r],
      });
    }
  }

  const merged: NormalizedRect[] = [];

  for (const line of lines) {
    line.rects.sort((a, b) => a.x - b.x);
    // Font-height-relative gap: shrinks automatically on dense A3 multi-column sheets!
    const maxSameLineGap = Math.min(
      0.018,
      Math.max(0.0045, line.maxHeight * 1.15),
    );

    let current = { ...line.rects[0] };

    for (let i = 1; i < line.rects.length; i += 1) {
      const next = line.rects[i];
      const currRight = current.x + current.width;
      const nextRight = next.x + next.width;

      if (next.x <= currRight + maxSameLineGap) {
        const minX = Math.min(current.x, next.x);
        const minY = Math.min(current.y, next.y);
        const maxRight = Math.max(currRight, nextRight);
        const maxBottom = Math.max(
          current.y + current.height,
          next.y + next.height,
        );

        current = {
          x: roundNorm(minX),
          y: roundNorm(minY),
          width: roundNorm(maxRight - minX),
          height: roundNorm(maxBottom - minY),
        };
      } else {
        merged.push(current);
        current = { ...next };
      }
    }

    merged.push(current);
  }

  merged.sort((a, b) => a.y - b.y || a.x - b.x);
  return merged;
}

export function domRectsToNormalized(
  rects: readonly RectLike[],
  pageRect: RectLike,
): NormalizedRect[] {
  if (pageRect.width <= 0 || pageRect.height <= 0 || rects.length === 0) {
    return [];
  }

  const pageRight = pageRect.left + pageRect.width;
  const pageBottom = pageRect.top + pageRect.height;
  const raw: NormalizedRect[] = [];

  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;

    const interLeft = Math.max(r.left, pageRect.left);
    const interTop = Math.max(r.top, pageRect.top);
    const interRight = Math.min(r.left + r.width, pageRight);
    const interBottom = Math.min(r.top + r.height, pageBottom);

    if (interRight <= interLeft || interBottom <= interTop) continue;

    const x = roundNorm((interLeft - pageRect.left) / pageRect.width);
    const y = roundNorm((interTop - pageRect.top) / pageRect.height);
    const x2 = roundNorm((interRight - pageRect.left) / pageRect.width);
    const y2 = roundNorm((interBottom - pageRect.top) / pageRect.height);
    const width = roundNorm(x2 - x);
    const height = roundNorm(y2 - y);

    if (
      width < MIN_NORM_WIDTH ||
      height < MIN_NORM_HEIGHT ||
      height > MAX_SINGLE_GLYPH_HEIGHT
    ) {
      continue;
    }

    raw.push({ x, y, width, height });
  }

  return coalesceSameLineRectsWithinSelection(raw);
}

export function normalizedToViewportRect(
  rect: NormalizedRect,
  pageWidth: number,
  pageHeight: number,
): ViewportRect {
  return {
    left: rect.x * pageWidth,
    top: rect.y * pageHeight,
    width: rect.width * pageWidth,
    height: rect.height * pageHeight,
  };
}

export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  pageRect: RectLike,
): NormalizedPoint | null {
  if (pageRect.width <= 0 || pageRect.height <= 0) return null;
  if (
    clientX < pageRect.left ||
    clientX > pageRect.left + pageRect.width ||
    clientY < pageRect.top ||
    clientY > pageRect.top + pageRect.height
  ) {
    return null;
  }

  return {
    x: roundNorm((clientX - pageRect.left) / pageRect.width),
    y: roundNorm((clientY - pageRect.top) / pageRect.height),
  };
}

export function normalizedRectToPdfPoints(
  rect: NormalizedRect,
  pdfPageWidth: number,
  pdfPageHeight: number,
): PdfPointRect {
  const x = rect.x * pdfPageWidth;
  const width = rect.width * pdfPageWidth;
  const height = rect.height * pdfPageHeight;
  const y = (1 - rect.y - rect.height) * pdfPageHeight;

  return { x, y, width, height };
}

export function pointInNormalizedRect(
  point: NormalizedPoint,
  rect: NormalizedRect,
  padding = 0.004,
): boolean {
  return (
    point.x >= rect.x - padding &&
    point.x <= rect.x + rect.width + padding &&
    point.y >= rect.y - padding &&
    point.y <= rect.y + rect.height + padding
  );
}

export function hitTestHighlightAnnotations(
  point: NormalizedPoint,
  pageAnnotations: readonly AnnotationRecord[],
  padding = 0.004,
): AnnotationRecord | null {
  for (let i = pageAnnotations.length - 1; i >= 0; i -= 1) {
    const ann = pageAnnotations[i];
    if (!ann || ann.deletedAt !== null || ann.payload.kind !== 'highlight') {
      continue;
    }

    for (const rect of ann.payload.rects) {
      if (pointInNormalizedRect(point, rect, padding)) {
        return ann;
      }
    }
  }
  return null;
}

export function getPopoverAnchorRect(
  rects: readonly NormalizedRect[],
): NormalizedRect {
  if (rects.length === 0) {
    return { x: 0.5, y: 0.5, width: 0, height: 0 };
  }

  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;

  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  let expanded = cleaned;
  if (cleaned.length === 3) {
    expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return `rgba(253, 224, 71, ${alpha})`;
  }

  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}