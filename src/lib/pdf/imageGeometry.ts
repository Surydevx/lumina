import { clamp01 } from '@/lib/pdf/normalizeCoords';
import type { NormalizedPoint, NormalizedRect } from '@/types/domain';

export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

const MIN_IMAGE_WIDTH_NORM = 0.06;

function roundNorm(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

/**
 * Computes an initial normalized image placement box preserving exact pixel
 * aspect ratio (`naturalWidth / naturalHeight`) on a page of aspect `pageAspectRatio`.
 */
export function computeInitialImageRect(params: {
  imageAspectRatio: number;
  pageAspectRatio: number;
  centerPoint?: NormalizedPoint;
  defaultWidthNorm?: number;
}): NormalizedRect {
  const {
    imageAspectRatio,
    pageAspectRatio,
    centerPoint = { x: 0.5, y: 0.35 },
    defaultWidthNorm = 0.36,
  } = params;

  const safeImgAspect = Math.max(0.1, imageAspectRatio || 1);
  const safePageAspect = Math.max(0.1, pageAspectRatio || 612 / 792);

  // normH = normW * (pageWidth / pageHeight) / (imgWidth / imgHeight)
  const heightPerWidth = safePageAspect / safeImgAspect;
  let width = Math.min(0.85, Math.max(MIN_IMAGE_WIDTH_NORM, defaultWidthNorm));
  let height = width * heightPerWidth;

  if (height > 0.65) {
    height = 0.65;
    width = height / heightPerWidth;
  }

  const x = clamp01(Math.min(1 - width, Math.max(0, centerPoint.x - width / 2)));
  const y = clamp01(
    Math.min(1 - height, Math.max(0, centerPoint.y - height / 2)),
  );

  return {
    x: roundNorm(x),
    y: roundNorm(y),
    width: roundNorm(width),
    height: roundNorm(height),
  };
}

/**
 * Clamps dragged image coordinates strictly inside the [0.0, 1.0] page bounds.
 */
export function computeDraggedImageRect(
  initial: NormalizedRect,
  deltaNormX: number,
  deltaNormY: number,
): NormalizedRect {
  const maxX = Math.max(0, 1 - initial.width);
  const maxY = Math.max(0, 1 - initial.height);

  return {
    x: roundNorm(Math.min(maxX, Math.max(0, initial.x + deltaNormX))),
    y: roundNorm(Math.min(maxY, Math.max(0, initial.y + deltaNormY))),
    width: initial.width,
    height: initial.height,
  };
}

/**
 * Aspect-ratio-locked 4-corner resize keeping the opposite corner anchored
 * and clamping strictly inside [0.0, 1.0] without image distortion.
 */
export function computeResizedImageRect(params: {
  initial: NormalizedRect;
  corner: ResizeCorner;
  deltaNormX: number;
  deltaNormY: number;
  imageAspectRatio: number;
  pageAspectRatio: number;
}): NormalizedRect {
  const {
    initial,
    corner,
    deltaNormX,
    deltaNormY,
    imageAspectRatio,
    pageAspectRatio,
  } = params;

  const safeImgAspect = Math.max(0.1, imageAspectRatio || 1);
  const safePageAspect = Math.max(0.1, pageAspectRatio || 612 / 792);
  const heightPerWidth = safePageAspect / safeImgAspect;

  const anchorRight = initial.x + initial.width;
  const anchorBottom = initial.y + initial.height;
  const isWest = corner === 'nw' || corner === 'sw';
  const isNorth = corner === 'nw' || corner === 'ne';

  // Project horizontal & vertical drag deltas into a unified candidate width
  const widthFromX = isWest
    ? initial.width - deltaNormX
    : initial.width + deltaNormX;
  const heightFromY = isNorth
    ? initial.height - deltaNormY
    : initial.height + deltaNormY;
  const widthFromY = heightFromY / heightPerWidth;

  const candidateWidth =
    Math.abs(deltaNormX) >= Math.abs(deltaNormY) ? widthFromX : widthFromY;

  // Bound max width so neither anchored nor dragged edge can escape [0, 1]
  const maxWidthByX = isWest ? anchorRight : 1 - initial.x;
  const maxHeightByY = isNorth ? anchorBottom : 1 - initial.y;
  const maxWidthByY = maxHeightByY / heightPerWidth;
  const maxWidth = Math.max(
    MIN_IMAGE_WIDTH_NORM,
    Math.min(maxWidthByX, maxWidthByY),
  );

  const width = Math.min(maxWidth, Math.max(MIN_IMAGE_WIDTH_NORM, candidateWidth));
  const height = width * heightPerWidth;

  const x = isWest ? anchorRight - width : initial.x;
  const y = isNorth ? anchorBottom - height : initial.y;

  return {
    x: roundNorm(clamp01(x)),
    y: roundNorm(clamp01(y)),
    width: roundNorm(width),
    height: roundNorm(height),
  };
}
