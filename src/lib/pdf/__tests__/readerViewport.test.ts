import { describe, expect, it } from 'vitest';
import {
  computePageMetrics,
  computeVirtualWindowRange,
  PDF_VIRTUAL_OVERSCAN,
} from '@/lib/pdf/pdfWorker';
import { getCanvasThemeFilterClass } from '@/lib/pdf/readerTheme';

describe('Milestone 2 — Virtualized PDF Viewport & Theme Isolation', () => {
  it('computes proportional page metrics across mobile, laptop, and 4K viewports', () => {
    const mobile = computePageMetrics({
      nativeWidth: 612,
      nativeHeight: 792,
      viewportWidth: 375,
      zoomLevel: 1.0,
    });
    const laptop = computePageMetrics({
      nativeWidth: 612,
      nativeHeight: 792,
      viewportWidth: 1440,
      zoomLevel: 1.0,
    });
    const ultraHdZoomed = computePageMetrics({
      nativeWidth: 612,
      nativeHeight: 792,
      viewportWidth: 3840,
      zoomLevel: 2.0,
    });

    // Aspect ratio preserved accurately across all screen widths & zoom levels
    const nativeAspect = 612 / 792;
    expect(Math.abs(mobile.cssWidth / mobile.cssHeight - nativeAspect)).toBeLessThan(0.01);
    expect(Math.abs(laptop.cssWidth / laptop.cssHeight - nativeAspect)).toBeLessThan(0.01);
    expect(
      Math.abs(ultraHdZoomed.cssWidth / ultraHdZoomed.cssHeight - nativeAspect),
    ).toBeLessThan(0.01);
    expect(ultraHdZoomed.cssWidth).toBeCloseTo(laptop.cssWidth * 2, -1);
  });

  it('strictly bounds mounted pages to visiblePages ± 2 even on a 1,200-page PDF', () => {
    const midBook = computeVirtualWindowRange({
      totalPages: 1200,
      firstVisibleIndex: 600,
      lastVisibleIndex: 601,
    });

    expect(PDF_VIRTUAL_OVERSCAN).toBe(2);
    expect(midBook.startIndex).toBe(598);
    expect(midBook.endIndex).toBe(603);
    expect(midBook.mountedCount).toBe(6);

    const startOfBook = computeVirtualWindowRange({
      totalPages: 1200,
      firstVisibleIndex: 0,
      lastVisibleIndex: 0,
    });
    expect(startOfBook.startIndex).toBe(0);
    expect(startOfBook.endIndex).toBe(2);
    expect(startOfBook.mountedCount).toBe(3);
  });

  it('isolates OLED Dark Mode inversion filter exclusively to canvas theme class', () => {
    expect(getCanvasThemeFilterClass('dark')).toBe('pdf-canvas-oled-dark');
    expect(getCanvasThemeFilterClass('sepia')).toBe('pdf-canvas-sepia');
    expect(getCanvasThemeFilterClass('light')).toBe('');
  });
});