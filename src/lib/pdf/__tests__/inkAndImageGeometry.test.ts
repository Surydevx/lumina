import { describe, expect, it } from 'vitest';
import {
  computeDraggedImageRect,
  computeInitialImageRect,
  computeResizedImageRect,
  type ResizeCorner,
} from '@/lib/pdf/imageGeometry';
import {
  buildInkSvgPath,
  findHitInkStrokeIds,
} from '@/lib/pdf/inkGeometry';
import {
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
  type AnnotationRecord,
} from '@/types/domain';

describe('Milestone 4 — Image Aspect-Locked Resize & Freehand Vector Ink Geometry', () => {
  const PAGE_W = 612;
  const PAGE_H = 792;
  const PAGE_ASPECT = PAGE_W / PAGE_H;

  it('preserves exact pixel aspect ratio across all 4 resize handles and clamps strictly inside [0, 1]', () => {
    const IMAGE_ASPECT = 16 / 9;
    const initial = computeInitialImageRect({
      imageAspectRatio: IMAGE_ASPECT,
      pageAspectRatio: PAGE_ASPECT,
      centerPoint: { x: 0.5, y: 0.5 },
      defaultWidthNorm: 0.4,
    });

    const initialPxRatio = (initial.width * PAGE_W) / (initial.height * PAGE_H);
    expect(initialPxRatio).toBeCloseTo(IMAGE_ASPECT, 3);

    const corners: ResizeCorner[] = ['nw', 'ne', 'sw', 'se'];
    for (const corner of corners) {
      const resized = computeResizedImageRect({
        initial,
        corner,
        deltaNormX: corner === 'nw' || corner === 'sw' ? -0.1 : 0.12,
        deltaNormY: corner === 'nw' || corner === 'ne' ? -0.05 : 0.05,
        imageAspectRatio: IMAGE_ASPECT,
        pageAspectRatio: PAGE_ASPECT,
      });

      const resizedPxRatio =
        (resized.width * PAGE_W) / (resized.height * PAGE_H);
      expect(resizedPxRatio).toBeCloseTo(IMAGE_ASPECT, 3);
      expect(resized.x).toBeGreaterThanOrEqual(0);
      expect(resized.y).toBeGreaterThanOrEqual(0);
      expect(resized.x + resized.width).toBeLessThanOrEqual(1.0001);
      expect(resized.y + resized.height).toBeLessThanOrEqual(1.0001);
    }
  });

  it('clamps dragged images inside [0, 1] page bounds', () => {
    const rect = { x: 0.2, y: 0.2, width: 0.35, height: 0.25 };
    const topLeftClamped = computeDraggedImageRect(rect, -0.9, -0.9);
    expect(topLeftClamped.x).toBe(0);
    expect(topLeftClamped.y).toBe(0);

    const bottomRightClamped = computeDraggedImageRect(rect, 0.95, 0.95);
    expect(bottomRightClamped.x).toBeCloseTo(0.65, 5);
    expect(bottomRightClamped.y).toBeCloseTo(0.75, 5);
  });

  it('generates smooth closed SVG paths via perfect-freehand and erases ONLY intersected stroke UUIDs', () => {
    const now = new Date().toISOString();
    const strokeA: AnnotationRecord = {
      id: 'stroke-a-uuid',
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'ink',
      color: '#38bdf8',
      quoteText: null,
      noteMarkdown: null,
      payload: {
        kind: 'ink',
        points: [
          [0.1, 0.2, 0.5],
          [0.2, 0.2, 0.65],
          [0.3, 0.2, 0.7],
        ],
        strokeWidth: 0.005,
        opacity: 0.92,
      },
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const strokeB: AnnotationRecord = {
      ...strokeA,
      id: 'stroke-b-uuid',
      color: '#f472b6',
      payload: {
        kind: 'ink',
        points: [
          [0.1, 0.7, 0.5],
          [0.3, 0.7, 0.6],
        ],
        strokeWidth: 0.005,
        opacity: 0.92,
      },
    };

    const svgPath = buildInkSvgPath({
      points: strokeA.payload.kind === 'ink' ? strokeA.payload.points : [],
      strokeWidthNorm: 0.005,
      surfaceWidth: 800,
      surfaceHeight: 1035,
    });

    expect(svgPath.startsWith('M ')).toBe(true);
    expect(svgPath.endsWith(' Z')).toBe(true);

    // Eraser passing through (0.2, 0.2) hits ONLY stroke A, leaving stroke B intact
    const hits = findHitInkStrokeIds({ x: 0.2, y: 0.2 }, [strokeA, strokeB]);
    expect(hits).toEqual(['stroke-a-uuid']);

    // Eraser in empty margin hits neither stroke
    const misses = findHitInkStrokeIds({ x: 0.85, y: 0.5 }, [strokeA, strokeB]);
    expect(misses).toEqual([]);
  });
});
