'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import {
  computePageMetrics,
  PDF_PAGE_GAP_PX,
  PDF_VIRTUAL_OVERSCAN,
  type PageNativeSize,
} from '@/lib/pdf/pdfWorker';
import { PdfPageCanvas } from '@/components/reader/PdfPageCanvas';
import { cn } from '@/lib/utils';
import type {
  NormalizedPoint,
  ReaderTool,
  TextMarkupStyle,
  ThemeMode,
} from '@/types/domain';

export interface VirtualPdfViewportHandle {
  scrollToPage: (pageNumber: number) => void;
  scrollToRatio: (ratio: number) => void;
  getScrollRatio: () => number;
}

interface VirtualPdfViewportProps {
  documentId: string;
  userId: string;
  pdfDoc: PDFDocumentProxy;
  defaultPageSize: PageNativeSize;
  zoomLevel: number;
  themeMode: ThemeMode;
  activeTool: ReaderTool;
  activeMarkupStyle: TextMarkupStyle;
  activeHighlightColor: string;
  activeInkColor: string;
  activeInkWidth: number;
  selectedAnnotationId: string | null;
  isTouchDevice: boolean;
  spacePanning: boolean;
  initialPage?: number;
  onSelectAnnotation: (annotationId: string | null) => void;
  onChangeMarkupStyle: (style: TextMarkupStyle) => void;
  onOpenNoteDrawer: (annotationId: string) => void;
  onDropImageFile: (
    pageNumber: number,
    file: File,
    pageAspectRatio: number,
    dropPoint?: NormalizedPoint,
  ) => void;
  onHoverPage?: (pageNumber: number, pageAspectRatio: number) => void;
  onPageChange: (pageNumber: number, scrollRatio: number) => void;
  onZoomChange: (nextZoom: number) => void;
  onUserScrollActivity?: () => void;
}

export const VirtualPdfViewport = forwardRef<
  VirtualPdfViewportHandle,
  VirtualPdfViewportProps
>(function VirtualPdfViewport(
  {
    documentId,
    userId,
    pdfDoc,
    defaultPageSize,
    zoomLevel,
    themeMode,
    activeTool,
    activeMarkupStyle,
    activeHighlightColor,
    activeInkColor,
    activeInkWidth,
    selectedAnnotationId,
    isTouchDevice,
    spacePanning,
    initialPage = 1,
    onSelectAnnotation,
    onChangeMarkupStyle,
    onOpenNoteDrawer,
    onDropImageFile,
    onHoverPage,
    onPageChange,
    onZoomChange,
    onUserScrollActivity,
  },
  ref,
) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const contentWrapperRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  const [isDraggingPan, setIsDraggingPan] = useState(false);

  const pageSizesRef = useRef<Map<number, PageNativeSize>>(new Map());
  const [, setSizeRevision] = useState(0);

  const prevZoomRef = useRef(zoomLevel);
  const initialScrollAppliedRef = useRef(false);
  const lastReportedPageRef = useRef<number>(initialPage);
  const scrollRafRef = useRef<number | null>(null);

  // Preserves exact X & Y focal point across pinch-zoom and +/- zoom
  const pendingFocalRef = useRef<{
    fx: number;
    fy: number;
    localX: number;
    localY: number;
  } | null>(null);

  // Mouse-only click-drag panning (touch uses hardware-accelerated native 1-finger momentum scroll!)
  const mousePanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  // Midpoint-anchored 2-finger vector pinch-to-zoom state
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    liveScale: number;
    originX: number;
    originY: number;
    localMidX: number;
    localMidY: number;
  } | null>(null);

  const isPanningMode = spacePanning || activeTool === 'pan';

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (el.clientWidth > 0) {
      setViewportWidth(el.clientWidth);
    }
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextWidth = Math.round(entry.contentRect.width);
      if (nextWidth > 0) {
        setViewportWidth((prev) =>
          prev === null || Math.abs(prev - nextWidth) > 4 ? nextWidth : prev,
        );
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const measuredWidth = viewportWidth ?? 390;

  const getMetricsForIndex = useCallback(
    (index: number) => {
      const pageNumber = index + 1;
      const native = pageSizesRef.current.get(pageNumber) ?? defaultPageSize;
      return computePageMetrics({
        nativeWidth: native.width,
        nativeHeight: native.height,
        viewportWidth: measuredWidth,
        zoomLevel,
      });
    },
    [defaultPageSize, measuredWidth, zoomLevel],
  );

  const defaultMetrics = computePageMetrics({
    nativeWidth: defaultPageSize.width,
    nativeHeight: defaultPageSize.height,
    viewportWidth: measuredWidth,
    zoomLevel,
  });

  // Explicit scrollable content width so zoomed pages pan left/right cleanly with 1 FINGER!
  const horizontalPad = measuredWidth < 640 ? 16 : 48;
  const contentWidth = Math.max(
    measuredWidth,
    defaultMetrics.cssWidth + horizontalPad,
  );

  const virtualizer = useVirtualizer({
    count: pdfDoc.numPages,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => getMetricsForIndex(index).cssHeight + PDF_PAGE_GAP_PX,
    overscan: isTouchDevice || zoomLevel >= 1.75 ? 1 : PDF_VIRTUAL_OVERSCAN,
  });

  // Preserve exact X & Y focal point across zoom & resize (never jumps A3 columns!)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      virtualizer.measure();
      return;
    }

    const zoomChanged = prevZoomRef.current !== zoomLevel;
    prevZoomRef.current = zoomLevel;

    let focal = pendingFocalRef.current;
    if (zoomChanged && !focal) {
      const localX = el.clientWidth / 2;
      const localY = el.clientHeight / 2;
      focal = {
        fx: (el.scrollLeft + localX) / Math.max(1, el.scrollWidth),
        fy: (el.scrollTop + localY) / Math.max(1, el.scrollHeight),
        localX,
        localY,
      };
    }
    pendingFocalRef.current = null;

    virtualizer.measure();

    if (zoomChanged && focal) {
      const target = focal;
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, target.fx * el.scrollWidth - target.localX);
        el.scrollTop = Math.max(0, target.fy * el.scrollHeight - target.localY);
      });
    }
  }, [zoomLevel, measuredWidth, virtualizer]);

  useEffect(() => {
    if (initialScrollAppliedRef.current || viewportWidth === null) return;
    if (initialPage > 1 && initialPage <= pdfDoc.numPages) {
      initialScrollAppliedRef.current = true;
      requestAnimationFrame(() => {
        virtualizer.scrollToIndex(initialPage - 1, { align: 'start' });
      });
    } else {
      initialScrollAppliedRef.current = true;
    }
  }, [initialPage, pdfDoc.numPages, viewportWidth, virtualizer]);

  const handleMeasureNativeSize = useCallback(
    (pageNumber: number, size: PageNativeSize) => {
      const existing = pageSizesRef.current.get(pageNumber);
      if (
        existing &&
        Math.abs(existing.width - size.width) < 1 &&
        Math.abs(existing.height - size.height) < 1
      ) {
        return;
      }

      const differsFromDefault =
        Math.abs(defaultPageSize.width - size.width) >= 1 ||
        Math.abs(defaultPageSize.height - size.height) >= 1;

      pageSizesRef.current.set(pageNumber, size);
      if (differsFromDefault) {
        setSizeRevision((rev) => rev + 1);
        virtualizer.measure();
      }
    },
    [defaultPageSize.height, defaultPageSize.width, virtualizer],
  );

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleScroll = useCallback(() => {
    if (!isTouchDevice) {
      onUserScrollActivity?.();
    }

    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollContainerRef.current;
      if (!el) return;

      const items = virtualizer.getVirtualItems();
      if (items.length === 0) return;

      const viewportCenter = el.scrollTop + el.clientHeight * 0.42;
      let closestIndex = items[0].index;
      let smallestDistance = Infinity;

      for (const item of items) {
        const itemCenter = item.start + item.size / 2;
        const dist = Math.abs(itemCenter - viewportCenter);
        if (dist < smallestDistance) {
          smallestDistance = dist;
          closestIndex = item.index;
        }
      }

      const nextPage = closestIndex + 1;
      if (nextPage !== lastReportedPageRef.current) {
        lastReportedPageRef.current = nextPage;
        const scrollable = Math.max(1, el.scrollHeight - el.clientHeight);
        const ratio = Math.min(1, Math.max(0, el.scrollTop / scrollable));
        onPageChange(nextPage, ratio);
      }
    });
  }, [isTouchDevice, onPageChange, onUserScrollActivity, virtualizer]);

  // Ctrl/Cmd + Wheel zoom on desktop + Midpoint-Anchored 2-Finger Vector Pinch-Zoom on phones!
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      pendingFocalRef.current = {
        fx: (el.scrollLeft + localX) / Math.max(1, el.scrollWidth),
        fy: (el.scrollTop + localY) / Math.max(1, el.scrollHeight),
        localX,
        localY,
      };
      const delta = event.deltaY < 0 ? 0.15 : -0.15;
      onZoomChange(
        Math.min(3.5, Math.max(0.5, Number((zoomLevel + delta).toFixed(2)))),
      );
    };

    const touchDistance = (t0: Touch, t1: Touch) =>
      Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        const t0 = event.touches[0];
        const t1 = event.touches[1];
        const rect = el.getBoundingClientRect();
        const localMidX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const localMidY = (t0.clientY + t1.clientY) / 2 - rect.top;

        pinchRef.current = {
          startDist: Math.max(10, touchDistance(t0, t1)),
          startZoom: zoomLevel,
          liveScale: 1,
          originX: el.scrollLeft + localMidX,
          originY: el.scrollTop + localMidY,
          localMidX,
          localMidY,
        };
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      const pinch = pinchRef.current;
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();

      const dist = touchDistance(event.touches[0], event.touches[1]);
      const ratio = dist / pinch.startDist;
      const clampedZoom = Math.min(3.5, Math.max(0.5, pinch.startZoom * ratio));
      const previewScale = clampedZoom / pinch.startZoom;
      pinch.liveScale = previewScale;

      if (contentWrapperRef.current) {
        // Anchored strictly to the exact midpoint between your 2 fingers (never jumps off Page 40!)
        contentWrapperRef.current.style.transformOrigin = `${pinch.originX}px ${pinch.originY}px`;
        contentWrapperRef.current.style.transform = `scale(${previewScale.toFixed(3)})`;
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      const pinch = pinchRef.current;
      if (!pinch || event.touches.length >= 2) return;
      pinchRef.current = null;

      if (contentWrapperRef.current) {
        contentWrapperRef.current.style.transform = '';
        contentWrapperRef.current.style.transformOrigin = '';
      }

      const nextZoom = Math.min(
        3.5,
        Math.max(0.5, Number((pinch.startZoom * pinch.liveScale).toFixed(2))),
      );
      if (Math.abs(nextZoom - pinch.startZoom) >= 0.06) {
        pendingFocalRef.current = {
          fx: pinch.originX / Math.max(1, el.scrollWidth),
          fy: pinch.originY / Math.max(1, el.scrollHeight),
          localX: pinch.localMidX,
          localY: pinch.localMidY,
        };
        onZoomChange(nextZoom);
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [onZoomChange, zoomLevel]);

  // Mouse-only 1-button Drag-to-Pan (touch uses 100% native hardware-accelerated 1-finger momentum scroll!)
  const handleMousePanDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanningMode || event.pointerType !== 'mouse' || event.button !== 0) {
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;

    event.preventDefault();
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // Safe fallback
    }
    setIsDraggingPan(true);
    mousePanRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: el.scrollLeft,
      startScrollTop: el.scrollTop,
    };
  };

  const handleMousePanMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = mousePanRef.current;
    const el = scrollContainerRef.current;
    if (!pan || !el || event.pointerId !== pan.pointerId) return;

    el.scrollLeft = pan.startScrollLeft - (event.clientX - pan.startX);
    el.scrollTop = pan.startScrollTop - (event.clientY - pan.startY);
  };

  const handleMousePanEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = mousePanRef.current;
    if (!pan || event.pointerId !== pan.pointerId) return;
    mousePanRef.current = null;
    setIsDraggingPan(false);
    try {
      scrollContainerRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      scrollToPage: (pageNumber: number) => {
        const clamped = Math.max(1, Math.min(pdfDoc.numPages, pageNumber));
        virtualizer.scrollToIndex(clamped - 1, { align: 'start' });
      },
      scrollToRatio: (ratio: number) => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const clamped = Math.min(1, Math.max(0, ratio));
        el.scrollTop = clamped * Math.max(0, el.scrollHeight - el.clientHeight);
      },
      getScrollRatio: () => {
        const el = scrollContainerRef.current;
        if (!el) return 0;
        const scrollable = Math.max(1, el.scrollHeight - el.clientHeight);
        return Math.min(1, Math.max(0, el.scrollTop / scrollable));
      },
    }),
    [pdfDoc.numPages, virtualizer],
  );

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      onPointerDown={handleMousePanDown}
      onPointerMove={handleMousePanMove}
      onPointerUp={handleMousePanEnd}
      onPointerCancel={handleMousePanEnd}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onSelectAnnotation(null);
        }
      }}
      data-testid="virtual-pdf-viewport"
      className={cn(
        'relative h-full w-full flex-1 select-none overflow-auto overscroll-contain touch-pan-x touch-pan-y',
        isPanningMode && (isDraggingPan ? 'cursor-grabbing' : 'cursor-grab'),
      )}
    >
      {viewportWidth !== null && (
        <div
          ref={contentWrapperRef}
          className="relative pb-36 pt-4 sm:pt-6"
          style={{
            width: `${contentWidth}px`,
            height: `${virtualizer.getTotalSize() + 148}px`,
          }}
        >
          {virtualItems.map((virtualRow) => {
            const pageNumber = virtualRow.index + 1;
            const metrics = getMetricsForIndex(virtualRow.index);

            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                className="absolute left-0 top-0"
                style={{
                  width: `${contentWidth}px`,
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start + 16}px)`,
                  contain: 'layout style',
                }}
              >
                <PdfPageCanvas
                  documentId={documentId}
                  userId={userId}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNumber}
                  cssWidth={metrics.cssWidth}
                  cssHeight={metrics.cssHeight}
                  scale={metrics.scale}
                  themeMode={themeMode}
                  activeTool={activeTool}
                  activeMarkupStyle={activeMarkupStyle}
                  activeHighlightColor={activeHighlightColor}
                  activeInkColor={activeInkColor}
                  activeInkWidth={activeInkWidth}
                  selectedAnnotationId={selectedAnnotationId}
                  isTouchDevice={isTouchDevice}
                  isPanningMode={isPanningMode}
                  onSelectAnnotation={onSelectAnnotation}
                  onChangeMarkupStyle={onChangeMarkupStyle}
                  onOpenNoteDrawer={onOpenNoteDrawer}
                  onDropImageFile={onDropImageFile}
                  onHoverPage={onHoverPage}
                  onMeasureNativeSize={handleMeasureNativeSize}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});