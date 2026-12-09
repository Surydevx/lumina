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

const MIN_NORM_SIZE = 0.0005;
const INTRA_SELECTION_DUPLICATE_EPS = 0.0005;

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
 * Converts browser DOM selection rects into normalized [0.0, 1.0] page coordinates
 * relative to the page container's bounding box.
 *
 * ANTI-MERGE INVARIANT:
 * - Deduplicates ONLY identical nested-span duplicates within a SINGLE selection event.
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
  const normalized: NormalizedRect[] = [];

  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;

    // Intersect candidate rect with this page's bounding box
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

    if (width < MIN_NORM_SIZE || height < MIN_NORM_SIZE) continue;

    // Skip exact duplicate rects emitted by nested text spans in the same Range
    const isExactDuplicate = normalized.some(
      (existing) =>
        Math.abs(existing.x - x) < INTRA_SELECTION_DUPLICATE_EPS &&
        Math.abs(existing.y - y) < INTRA_SELECTION_DUPLICATE_EPS &&
        Math.abs(existing.width - width) < INTRA_SELECTION_DUPLICATE_EPS &&
        Math.abs(existing.height - height) < INTRA_SELECTION_DUPLICATE_EPS,
    );

    if (!isExactDuplicate) {
      normalized.push({ x, y, width, height });
    }
  }

  return normalized;
}

/**
 * Projects a normalized [0.0, 1.0] rectangle into CSS pixel dimensions
 * for any target screen width or zoom factor.
 */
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

/**
 * Converts a client pointer coordinate to normalized [0.0, 1.0] page space.
 * Returns null if the pointer lies outside the page container.
 */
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

/**
 * Transforms a top-left normalized [0.0, 1.0] rect into bottom-left PDF point space
 * for non-destructive export via pdf-lib.
 */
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

/**
 * Deterministic reverse-stacking hit-test for highlight annotations on a page.
 * When two highlights overlap, returns ONLY the single topmost annotation UUID
 * so clicks never affect underlying or adjacent annotations.
 */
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

/**
 * Computes a popover anchor bounding box for a single annotation's rects
 * (strictly for UI popover positioning — never mutates geometry).
 */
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

/**
 * Converts a 3-digit or 6-digit hex color string into CSS rgba() with fallback.
 */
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