'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ForwardedRef,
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

export const VirtualPdfViewport = forwardRef(function VirtualPdfViewport(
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
    initialPage = 1,
    onSelectAnnotation,
    onChangeMarkupStyle,
    onOpenNoteDrawer,
    onDropImageFile,
    onHoverPage,
    onPageChange,
    onZoomChange,
    onUserScrollActivity,
  }: VirtualPdfViewportProps,
  ref: ForwardedRef<VirtualPdfViewportHandle>,
) {
  const scrollContainerRef = useRef(null as HTMLDivElement | null);
  const [viewportWidth, setViewportWidth] = useState(null as number | null);

  const pageSizesRef = useRef(new Map() as Map<number, PageNativeSize>);
  const [, setSizeRevision] = useState(0);

  const prevZoomRef = useRef(zoomLevel);
  const initialScrollAppliedRef = useRef(false);
  const lastReportedPageRef = useRef(initialPage);
  const scrollRafRef = useRef(null as number | null);

  // Measure real width synchronously before first PDF canvas paints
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

  const virtualizer = useVirtualizer({
    count: pdfDoc.numPages,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => getMetricsForIndex(index).cssHeight + PDF_PAGE_GAP_PX,
    overscan: isTouchDevice || zoomLevel >= 1.75 ? 1 : PDF_VIRTUAL_OVERSCAN,
  });

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      virtualizer.measure();
      return;
    }

    const scrollable = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratioBefore = el.scrollTop / scrollable;
    const zoomChanged = prevZoomRef.current !== zoomLevel;
    prevZoomRef.current = zoomLevel;

    virtualizer.measure();

    if (zoomChanged) {
      requestAnimationFrame(() => {
        const nextScrollable = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = ratioBefore * nextScrollable;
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

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.1 : -0.1;
      onZoomChange(
        Math.min(3.0, Math.max(0.5, Number((zoomLevel + delta).toFixed(2)))),
      );
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onZoomChange, zoomLevel]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToPage: (pageNumber: number) => {
        const clamped = Math.max(1, Math.min(pdfDoc.numPages, pageNumber));
        lastReportedPageRef.current = clamped;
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
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onSelectAnnotation(null);
        }
      }}
      data-testid="virtual-pdf-viewport"
      className="relative h-full w-full flex-1 select-none overflow-auto overscroll-contain"
    >
      {viewportWidth !== null && (
        <div
          className="relative mx-auto w-full pb-36 pt-4 sm:pt-6"
          style={{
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
                className="absolute left-0 top-0 flex w-full justify-center px-2 sm:px-6"
                style={{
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