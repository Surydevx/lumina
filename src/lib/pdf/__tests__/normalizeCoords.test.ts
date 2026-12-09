import { describe, expect, it } from 'vitest';
import {
  clientPointToNormalized,
  domRectsToNormalized,
  hitTestHighlightAnnotations,
  normalizedRectToPdfPoints,
  normalizedToViewportRect,
} from '@/lib/pdf/normalizeCoords';
import { computePageMetrics } from '@/lib/pdf/pdfWorker';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
  type AnnotationRecord,
} from '@/types/domain';

describe('Milestone 3 (a) — Normalized Coordinate Invariance Across Viewports & Zoom', () => {
  it('round-trips DOM coordinates within < 0.5px error across mobile, laptop, and 4K viewports at 0.75x–2.5x zoom', () => {
    // Capture a highlight on a 1440px laptop at 1.0x zoom (US Letter native 612x792)
    const originMetrics = computePageMetrics({
      nativeWidth: 612,
      nativeHeight: 792,
      viewportWidth: 1440,
      zoomLevel: 1.0,
    });
    const originPageRect = {
      left: 280,
      top: 96,
      width: originMetrics.cssWidth,
      height: originMetrics.cssHeight,
    };

    // Original selection rect at (20% from left, 30% from top, 45% width, 2.5% height)
    const sourceClientRect = {
      left: originPageRect.left + originPageRect.width * 0.2,
      top: originPageRect.top + originPageRect.height * 0.3,
      width: originPageRect.width * 0.45,
      height: originPageRect.height * 0.025,
    };

    const normalized = domRectsToNormalized([sourceClientRect], originPageRect);
    expect(normalized).toHaveLength(1);
    const normRect = normalized[0];

    const targets = [
      { label: 'Mobile 375px @ 0.75x', viewportWidth: 375, zoomLevel: 0.75 },
      { label: 'Mobile 375px @ 1.0x', viewportWidth: 375, zoomLevel: 1.0 },
      { label: 'Laptop 1440px @ 1.5x', viewportWidth: 1440, zoomLevel: 1.5 },
      { label: '4K 3840px @ 1.0x', viewportWidth: 3840, zoomLevel: 1.0 },
      { label: '4K 3840px @ 2.5x', viewportWidth: 3840, zoomLevel: 2.5 },
    ];

    for (const target of targets) {
      const targetMetrics = computePageMetrics({
        nativeWidth: 612,
        nativeHeight: 792,
        viewportWidth: target.viewportWidth,
        zoomLevel: target.zoomLevel,
      });

      const projected = normalizedToViewportRect(
        normRect,
        targetMetrics.cssWidth,
        targetMetrics.cssHeight,
      );

      // Re-normalize from the target viewport to verify zero cumulative drift
      const targetPageRect = {
        left: 42,
        top: 64,
        width: targetMetrics.cssWidth,
        height: targetMetrics.cssHeight,
      };
      const roundTripped = domRectsToNormalized(
        [
          {
            left: targetPageRect.left + projected.left,
            top: targetPageRect.top + projected.top,
            width: projected.width,
            height: projected.height,
          },
        ],
        targetPageRect,
      );

      expect(roundTripped).toHaveLength(1);
      const backToPx = normalizedToViewportRect(
        roundTripped[0],
        targetMetrics.cssWidth,
        targetMetrics.cssHeight,
      );

      expect(Math.abs(backToPx.left - projected.left)).toBeLessThan(0.5);
      expect(Math.abs(backToPx.top - projected.top)).toBeLessThan(0.5);
      expect(Math.abs(backToPx.width - projected.width)).toBeLessThan(0.5);
      expect(Math.abs(backToPx.height - projected.height)).toBeLessThan(0.5);
    }
  });

  it('converts top-left normalized rects accurately to bottom-left PDF point coordinates', () => {
    const pdfRect = normalizedRectToPdfPoints(
      { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
      612,
      792,
    );

    expect(pdfRect.x).toBeCloseTo(61.2, 4);
    expect(pdfRect.width).toBeCloseTo(306.0, 4);
    expect(pdfRect.height).toBeCloseTo(39.6, 4);
    // Top-left y=0.2, height=0.05 => bottom edge at 0.25 from top => 0.75 from bottom
    expect(pdfRect.y).toBeCloseTo(0.75 * 792, 4);
  });

  it('hit-tests overlapping highlights deterministically by selecting ONLY the topmost UUID', () => {
    const now = new Date().toISOString();
    const sharedRect = [{ x: 0.15, y: 0.4, width: 0.6, height: 0.03 }];

    const bottomHighlight: AnnotationRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Base overlapping phrase',
      noteMarkdown: null,
      payload: { kind: 'highlight', rects: sharedRect },
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const topHighlight: AnnotationRecord = {
      ...bottomHighlight,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      color: HIGHLIGHT_SWATCHES[3].hex,
    };

    const pageRect = { left: 100, top: 50, width: 800, height: 1000 };
    const clickPoint = clientPointToNormalized(350, 465, pageRect);
    expect(clickPoint).not.toBeNull();

    // Clicking shared coordinates selects ONLY topmost highlight B
    const hit1 = hitTestHighlightAnnotations(clickPoint!, [
      bottomHighlight,
      topHighlight,
    ]);
    expect(hit1?.id).toBe(topHighlight.id);

    // After B is removed, clicking the same point cleanly resolves to underlying highlight A
    const hit2 = hitTestHighlightAnnotations(clickPoint!, [bottomHighlight]);
    expect(hit2?.id).toBe(bottomHighlight.id);
  });

  it('coalesces ^nP_r / ^nC_r superscript + base + subscript math glyphs cleanly onto one line', () => {
    const pageRect = { left: 0, top: 0, width: 1000, height: 1400 };
    // Simulate LaTeX ^nP_r: tiny top-left "n", tall middle "P", tiny bottom-right "r"
    const mathGlyphs = [
      { left: 200, top: 298, width: 6, height: 8 },  // superscript n
      { left: 207, top: 300, width: 12, height: 16 }, // base P
      { left: 220, top: 310, width: 6, height: 8 },  // subscript r
    ];

    const normalized = domRectsToNormalized(mathGlyphs, pageRect);
    expect(normalized).toHaveLength(1);
    expect(normalized[0].x).toBeCloseTo(0.2, 3);
    expect(normalized[0].width).toBeCloseTo(0.026, 3);
  });

  it('never bridges across a 2-column A3 gutter even on the exact same vertical line', () => {
    const pageRect = { left: 0, top: 0, width: 1200, height: 1700 };
    // Dense A3 small font (~12px tall) in Column 1 vs Column 2 separated by a 36px (3%) gutter
    const twoColumnRects = [
      { left: 60, top: 400, width: 480, height: 12 },  // Column 1 (ends at 540px = 45%)
      { left: 576, top: 400, width: 480, height: 12 }, // Column 2 (starts at 576px = 48%)
    ];

    const normalized = domRectsToNormalized(twoColumnRects, pageRect);
    expect(normalized).toHaveLength(2);
  });
});