import { getStroke } from 'perfect-freehand';
import type {
  AnnotationRecord,
  InkPoint,
  NormalizedPoint,
} from '@/types/domain';

function average(a: number, b: number): number {
  return (a + b) / 2;
}

/**
 * Converts perfect-freehand outline vertices into a smooth closed SVG path (`d`).
 */
export function getSvgPathFromStroke(points: readonly number[][]): string {
  const len = points.length;
  if (len < 2) return '';

  const first = points[0];
  const second = points[1];
  if (!first || !second) return '';

  let d = `M ${first[0].toFixed(2)} ${first[1].toFixed(2)} Q ${first[0].toFixed(2)} ${first[1].toFixed(2)} ${average(first[0], second[0]).toFixed(2)} ${average(first[1], second[1]).toFixed(2)}`;

  for (let i = 1; i < len - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    if (!curr || !next) continue;
    d += ` T ${average(curr[0], next[0]).toFixed(2)} ${average(curr[1], next[1]).toFixed(2)}`;
  }

  d += ' Z';
  return d;
}

/**
 * Projects normalized [x, y, pressure] ink tuples onto a target width × height
 * coordinate surface (DOM CSS px or PDF points) and returns a smooth SVG path.
 */
export function buildInkSvgPath(params: {
  points: readonly InkPoint[];
  strokeWidthNorm: number;
  surfaceWidth: number;
  surfaceHeight: number;
}): string {
  const { points, strokeWidthNorm, surfaceWidth, surfaceHeight } = params;
  if (points.length === 0 || surfaceWidth <= 0 || surfaceHeight <= 0) {
    return '';
  }

  const scaledPoints = points.map(([x, y, p]) => [
    x * surfaceWidth,
    y * surfaceHeight,
    p,
  ]);

  // Duplicate single-tap dot so perfect-freehand renders a crisp dot
  if (scaledPoints.length === 1) {
    const only = scaledPoints[0];
    scaledPoints.push([only[0] + 0.01, only[1] + 0.01, only[2]]);
  }

  const outline = getStroke(scaledPoints, {
    size: Math.max(1.5, strokeWidthNorm * surfaceWidth),
    thinning: 0.45,
    smoothing: 0.55,
    streamline: 0.5,
    simulatePressure: false,
    easing: (t) => t,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  });

  return getSvgPathFromStroke(outline);
}

/**
 * Appends a new normalized ink sample only if it moves past the micro-jitter
 * threshold, keeping JSONB stroke records compact without losing curve fidelity.
 */
export function appendSamplePoint(
  points: InkPoint[],
  candidate: InkPoint,
  minDistance = 0.0018,
): InkPoint[] {
  if (points.length === 0) {
    return [candidate];
  }
  const prev = points[points.length - 1];
  const dx = candidate[0] - prev[0];
  const dy = candidate[1] - prev[1];
  if (dx * dx + dy * dy < minDistance * minDistance) {
    return points;
  }
  return [...points, candidate];
}

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const projX = ax + t * abx;
  const projY = ay + t * aby;
  const dx = px - projX;
  const dy = py - projY;
  return dx * dx + dy * dy;
}

/**
 * Fast AABB + exact segment-distance hit-testing for the Stroke Eraser tool.
 * Returns IDs of ink strokes intersected by the eraser pointer.
 */
export function findHitInkStrokeIds(
  point: NormalizedPoint,
  strokes: readonly AnnotationRecord[],
  toleranceNorm = 0.015,
): string[] {
  const hitIds: string[] = [];

  for (const ann of strokes) {
    if (ann.deletedAt !== null || ann.payload.kind !== 'ink') continue;
    const { points, strokeWidth } = ann.payload;
    if (points.length === 0) continue;

    const threshold = toleranceNorm + strokeWidth * 0.75;
    const thresholdSq = threshold * threshold;

    // 1. Fast AABB pre-filter
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const [x, y] of points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    if (
      point.x < minX - threshold ||
      point.x > maxX + threshold ||
      point.y < minY - threshold ||
      point.y > maxY + threshold
    ) {
      continue;
    }

    // 2. Exact segment-distance test
    if (points.length === 1) {
      const dx = point.x - points[0][0];
      const dy = point.y - points[0][1];
      if (dx * dx + dy * dy <= thresholdSq) {
        hitIds.push(ann.id);
      }
      continue;
    }

    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (
        pointToSegmentDistanceSq(point.x, point.y, a[0], a[1], b[0], b[1]) <=
        thresholdSq
      ) {
        hitIds.push(ann.id);
        break;
      }
    }
  }

  return hitIds;
}
