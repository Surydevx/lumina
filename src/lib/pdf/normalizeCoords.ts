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

const MIN_NORM_WIDTH = 0.0012;
const MIN_NORM_HEIGHT = 0.003;
const MAX_SINGLE_GLYPH_HEIGHT = 0.14;
/** Horizontal gap threshold (~2.4% of page width): bridges spaces/italics/math without bridging 2-column gaps */
const MAX_SAME_LINE_GAP_NORM = 0.024;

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
 * Prevents pdf.js `.markedContent` wrapper spans & empty whitespace/br nodes from
 * emitting overlapping duplicate boxes (especially in LaTeX / math PDFs).
 */
export function getLeafTextClientRects(range: Range): DOMRect[] {
  if (range.collapsed) return [];

  // Fast path: selection inside a single text node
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
      const end =
        node === range.endContainer ? range.endOffset : value.length;

      if (end > start && value.slice(start, end).trim().length > 0) {
        const subRange = document.createRange();
        subRange.setStart(node, start);
        subRange.setEnd(node, end);
        for (const r of Array.from(subRange.getClientRects())) {
          if (r.width > 0.5 && r.height > 1) {
            rects.push(r);
          }
        }
      }
    }
    node = walker.nextNode();
  }

  return rects.length > 0 ? rects : Array.from(range.getClientRects());
}

/**
 * Coalesces fragmented glyph/italic/math rects that belong to the SAME visual
 * line within ONE single selection event, without ever merging different annotations
 * or bridging across multi-column gutters.
 */
function coalesceSameLineRectsWithinSelection(
  rects: NormalizedRect[],
): NormalizedRect[] {
  if (rects.length <= 1) return rects;

  // Group rects into visual lines based on vertical overlap / center alignment
  const sortedByY = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: NormalizedRect[][] = [];

  for (const r of sortedByY) {
    let placed = false;
    const rCenterY = r.y + r.height / 2;

    for (const line of lines) {
      const anchor = line[0];
      const aBottom = anchor.y + anchor.height;
      const rBottom = r.y + r.height;
      const overlapY = Math.min(aBottom, rBottom) - Math.max(anchor.y, r.y);
      const minH = Math.min(anchor.height, r.height);
      const anchorCenterY = anchor.y + anchor.height / 2;

      const verticallyAligned =
        overlapY >= minH * 0.4 ||
        Math.abs(rCenterY - anchorCenterY) <= Math.max(anchor.height, r.height) * 0.55;

      if (verticallyAligned) {
        line.push(r);
        placed = true;
        break;
      }
    }

    if (!placed) {
      lines.push([r]);
    }
  }

  const merged: NormalizedRect[] = [];

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let current = { ...line[0] };

    for (let i = 1; i < line.length; i += 1) {
      const next = line[i];
      const currRight = current.x + current.width;
      const nextRight = next.x + next.width;

      if (next.x <= currRight + MAX_SAME_LINE_GAP_NORM) {
        const minY = Math.min(current.y, next.y);
        const maxBottom = Math.max(
          current.y + current.height,
          next.y + next.height,
        );
        const maxRight = Math.max(currRight, nextRight);

        current = {
          x: roundNorm(Math.min(current.x, next.x)),
          y: roundNorm(minY),
          width: roundNorm(maxRight - Math.min(current.x, next.x)),
          height: roundNorm(maxBottom - minY),
        };
      } else {
        merged.push(current);
        current = { ...next };
      }
    }

    merged.push(current);
  }

  return merged;
}

/**
 * Converts browser DOM selection rects into clean normalized [0.0, 1.0] page coordinates
 * relative to the page container's bounding box.
 *
 * ANTI-MERGE INVARIANT:
 * - Coalesces fragmented glyph/italic/math rects ONLY within a SINGLE selection event.
 * - NEVER merges, unions, or consolidates rects across separate annotations.
 */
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
  padding = 0.002,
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
): AnnotationRecord | null {
  for (let i = pageAnnotations.length - 1; i >= 0; i -= 1) {
    const ann = pageAnnotations[i];
    if (!ann || ann.deletedAt !== null || ann.payload.kind !== 'highlight') {
      continue;
    }

    for (const rect of ann.payload.rects) {
      if (pointInNormalizedRect(point, rect)) {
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