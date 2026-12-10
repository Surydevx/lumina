'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type {
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import { toast } from 'sonner';
import { AnnotationPopover } from '@/components/reader/AnnotationPopover';
import { AreaHighlightLayer } from '@/components/reader/AreaHighlightLayer';
import { HighlightLayer } from '@/components/reader/HighlightLayer';
import { ImageOverlayLayer } from '@/components/reader/ImageOverlayLayer';
import { InkLayer } from '@/components/reader/InkLayer';
import {
  SelectionPopover,
  type SelectionDraft,
} from '@/components/reader/SelectionPopover';
import {
  clientPointToNormalized,
  domRectsToNormalized,
  getLeafTextClientRects,
  hitTestHighlightAnnotations,
} from '@/lib/pdf/normalizeCoords';
import {
  buildPageCacheKey,
  getCachedPageCanvas,
  getCachedTextContent,
  setCachedTextContent,
  takeCachedPageCanvas,
} from '@/lib/pdf/pageRenderCache';
import {
  DESKTOP_MAX_CANVAS_PIXELS,
  getPdfJs,
  MAX_RENDER_DPR,
  MOBILE_MAX_CANVAS_PIXELS,
  MOBILE_MIN_CANVAS_WIDTH_PX,
  type PageNativeSize,
  type PdfJsLib,
} from '@/lib/pdf/pdfWorker';
import {
  getCanvasThemeFilterClass,
  READER_THEMES,
} from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import { useReaderStore } from '@/store/useReaderStore';
import type {
  AnnotationRecord,
  NormalizedPoint,
  ReaderTool,
  TextMarkupStyle,
  ThemeMode,
} from '@/types/domain';

type PdfTextLayerInstance = InstanceType<PdfJsLib['TextLayer']>;
type PdfPageProxy = Awaited<ReturnType<PDFDocumentProxy['getPage']>>;
type PdfPageViewport = ReturnType<PdfPageProxy['getViewport']>;

interface PdfPageCanvasProps {
  documentId: string;
  userId: string;
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
  scale: number;
  themeMode: ThemeMode;
  activeTool: ReaderTool;
  activeMarkupStyle: TextMarkupStyle;
  activeHighlightColor: string;
  activeInkColor: string;
  activeInkWidth: number;
  selectedAnnotationId: string | null;
  isTouchDevice: boolean;
  isPanningMode: boolean;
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
  onMeasureNativeSize?: (pageNumber: number, size: PageNativeSize) => void;
}

function isCancelledPdfError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'RenderingCancelledException' ||
    error.name === 'AbortException' ||
    error.message.includes('cancelled')
  );
}

export const PdfPageCanvas = memo(function PdfPageCanvas({
  documentId,
  userId,
  pdfDoc,
  pageNumber,
  cssWidth,
  cssHeight,
  scale,
  themeMode,
  activeTool,
  activeMarkupStyle,
  activeHighlightColor,
  activeInkColor,
  activeInkWidth,
  selectedAnnotationId,
  isTouchDevice,
  isPanningMode,
  onSelectAnnotation,
  onChangeMarkupStyle,
  onOpenNoteDrawer,
  onDropImageFile,
  onHoverPage,
  onMeasureNativeSize,
}: PdfPageCanvasProps) {
  const pageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    active: boolean;
  }>({ x: 0, y: 0, active: false });
  const anyPointerDownRef = useRef(false);
  const touchSelectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const [rendered, setRendered] = useState(false);
  const [isDragOverImage, setIsDragOverImage] = useState(false);
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(
    null,
  );
  const [openNoteForId, setOpenNoteForId] = useState<string | null>(null);

  const createAnnotation = useAnnotationsStore((s) => s.createAnnotation);
  const updateAnnotation = useAnnotationsStore((s) => s.updateAnnotation);
  const softDeleteAnnotation = useAnnotationsStore(
    (s) => s.softDeleteAnnotation,
  );
  const selectedAnnotation = useAnnotationsStore((s) => {
    if (!selectedAnnotationId) return null;
    const rec = s.byId[selectedAnnotationId];
    return rec && rec.pageNumber === pageNumber ? rec : null;
  });

  const theme = READER_THEMES[themeMode];
  const canvasFilterClass = getCanvasThemeFilterClass(themeMode);
  const textInteractionEnabled =
    !isPanningMode && (activeTool === 'select' || activeTool === 'highlight');
  const imageInteractionEnabled =
    !isPanningMode &&
    (activeTool === 'select' ||
      activeTool === 'highlight' ||
      activeTool === 'image');
  const pageAspectRatio = cssWidth / Math.max(1, cssHeight);

  // Release canvas GPU/VRAM backing buffer on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (touchSelectionTimerRef.current) {
        clearTimeout(touchSelectionTimerRef.current);
      }
    };
  }, []);

  const extractSelectionDraftForPage = useCallback((): SelectionDraft | null => {
    const container = pageContainerRef.current;
    const textLayer = textLayerRef.current;
    if (!container || !textLayer) return null;

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return null;
    }

    const range = selection.getRangeAt(0);
    // Ensure selection actually belongs to THIS page's TextLayer
    if (
      !textLayer.contains(range.startContainer) &&
      !textLayer.contains(range.endContainer)
    ) {
      return null;
    }

    const quoteText = selection.toString().replace(/\s+/g, ' ').trim();
    if (quoteText.length === 0) return null;

    const pageRect = container.getBoundingClientRect();
    const clientRects = getLeafTextClientRects(range);
    const normalizedRects = domRectsToNormalized(clientRects, pageRect);
    if (normalizedRects.length === 0) return null;

    return {
      pageNumber,
      rects: normalizedRects,
      quoteText,
    };
  }, [pageNumber]);

  useEffect(() => {
    const markDown = () => {
      anyPointerDownRef.current = true;
    };
    const markUp = () => {
      anyPointerDownRef.current = false;
    };
    window.addEventListener('pointerdown', markDown, { passive: true });
    window.addEventListener('pointerup', markUp, { passive: true });
    window.addEventListener('pointercancel', markUp, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', markDown);
      window.removeEventListener('pointerup', markUp);
      window.removeEventListener('pointercancel', markUp);
    };
  }, []);

  // On Android/iOS touchscreens, adjusting OS selection handles fires `selectionchange`
  // without firing pointerup on TextLayer. Wait until finger lifts (240ms debounce).
  useEffect(() => {
    if (!textInteractionEnabled) return;

    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionDraft(null);
        return;
      }

      if (!isTouchDevice) return;

      if (touchSelectionTimerRef.current) {
        clearTimeout(touchSelectionTimerRef.current);
      }
      touchSelectionTimerRef.current = setTimeout(() => {
        if (anyPointerDownRef.current) return;
        const draft = extractSelectionDraftForPage();
        if (draft) {
          onSelectAnnotation(null);
          setOpenNoteForId(null);
          setSelectionDraft(draft);
        }
      }, 240);
    };

    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      if (touchSelectionTimerRef.current) {
        clearTimeout(touchSelectionTimerRef.current);
      }
    };
  }, [
    extractSelectionDraftForPage,
    isTouchDevice,
    onSelectAnnotation,
    textInteractionEnabled,
  ]);

  // Double-buffered offscreen render + 0ms LRU cache + cached TextContent
  useEffect(() => {
    let cancelled = false;
    let activeRenderTask: RenderTask | null = null;
    let activeTextLayer: PdfTextLayerInstance | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let textLayerTimer: ReturnType<typeof setTimeout> | null = null;
    let activeOffscreen: HTMLCanvasElement | null = null;

    const coarsePointer =
      typeof window !== 'undefined' &&
      window.matchMedia('(pointer: coarse)').matches;
    const hardwareDpr =
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    const basePixels = Math.max(1, cssWidth * cssHeight);
    const maxPixels = coarsePointer
      ? MOBILE_MAX_CANVAS_PIXELS
      : DESKTOP_MAX_CANVAS_PIXELS;
    const budgetDpr = Math.sqrt(maxPixels / basePixels);

    // Crisp native OLED alignment + >= 1200px min backing width on narrow phones
    const minWidthDpr =
      coarsePointer && cssWidth < 500
        ? MOBILE_MIN_CANVAS_WIDTH_PX / Math.max(1, cssWidth)
        : 1.5;
    const targetDpr = Math.max(hardwareDpr, minWidthDpr);
    const dpr = Math.max(1, Math.min(targetDpr, MAX_RENDER_DPR, budgetDpr));
    const dprBucket = Math.round(dpr * 10);
    const cacheKey = buildPageCacheKey(documentId, pageNumber, cssWidth, dprBucket);

    async function mountTextLayer(
      pdfjs: PdfJsLib,
      page: PdfPageProxy,
      cssViewport: PdfPageViewport,
    ) {
      const textContainer = textLayerRef.current;
      if (!textContainer || cancelled) return;

      let textContent = getCachedTextContent(documentId, pageNumber);
      if (!textContent) {
        textContent = await page.getTextContent();
        if (cancelled) return;
        setCachedTextContent(documentId, pageNumber, textContent);
      }

      textContainer.replaceChildren();
      textContainer.style.width = `${cssViewport.width}px`;
      textContainer.style.height = `${cssViewport.height}px`;
      textContainer.style.setProperty(
        '--scale-factor',
        String(cssViewport.scale),
      );
      textContainer.style.setProperty(
        '--total-scale-factor',
        String(cssViewport.scale),
      );

      activeTextLayer = new pdfjs.TextLayer({
        textContentSource: textContent,
        container: textContainer,
        viewport: cssViewport,
      });

      await activeTextLayer.render();
      if (cancelled) return;

      const endOfContent = document.createElement('div');
      endOfContent.className = 'endOfContent';
      textContainer.append(endOfContent);
    }

    async function renderPage() {
      const visibleCanvas = canvasRef.current;
      if (!visibleCanvas || cancelled) return;

      // 0ms Instant Cache Hit — going Page 2 -> Page 1 NEVER reloads or flashes!
      const cached = getCachedPageCanvas(cacheKey);
      if (cached) {
        const ctx = visibleCanvas.getContext('2d', { alpha: false });
        if (ctx) {
          visibleCanvas.width = cached.canvas.width;
          visibleCanvas.height = cached.canvas.height;
          visibleCanvas.style.width = `${cached.cssWidth}px`;
          visibleCanvas.style.height = `${cached.cssHeight}px`;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(cached.canvas, 0, 0);
          setRendered(true);

          textLayerTimer = setTimeout(() => {
            void (async () => {
              if (cancelled) return;
              try {
                const [pdfjs, page] = await Promise.all([
                  getPdfJs(),
                  pdfDoc.getPage(pageNumber),
                ]);
                if (cancelled) return;
                await mountTextLayer(pdfjs, page, page.getViewport({ scale }));
              } catch (err) {
                if (!cancelled && !isCancelledPdfError(err)) {
                  console.error(`[PdfPageCanvas] TextLayer error:`, err);
                }
              }
            })();
          }, 0);
          return;
        }
      }

      try {
        const [pdfjs, page] = await Promise.all([
          getPdfJs(),
          pdfDoc.getPage(pageNumber),
        ]);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        onMeasureNativeSize?.(pageNumber, {
          width: baseViewport.width,
          height: baseViewport.height,
        });

        const cssViewport = page.getViewport({ scale });
        const renderViewport = page.getViewport({ scale: scale * dpr });

        // Double-buffer: render onto an offscreen canvas so the visible canvas NEVER wipes blank!
        const offscreen = document.createElement('canvas');
        activeOffscreen = offscreen;
        offscreen.width = Math.max(1, Math.round(renderViewport.width));
        offscreen.height = Math.max(1, Math.round(renderViewport.height));

        const offCtx = offscreen.getContext('2d', { alpha: false });
        if (!offCtx || cancelled) return;

        activeRenderTask = page.render({
          canvasContext: offCtx,
          viewport: renderViewport,
        });

        await activeRenderTask.promise;
        if (cancelled) return;

        // Atomic 1-frame swap onto visible canvas
        const visCtx = visibleCanvas.getContext('2d', { alpha: false });
        if (visCtx) {
          visibleCanvas.width = offscreen.width;
          visibleCanvas.height = offscreen.height;
          visibleCanvas.style.width = `${cssWidth}px`;
          visibleCanvas.style.height = `${cssHeight}px`;
          visCtx.setTransform(1, 0, 0, 1, 0, 0);
          visCtx.drawImage(offscreen, 0, 0);
        }

        // Hand offscreen buffer straight to byte-budget LRU cache (zero extra copy!)
        activeOffscreen = null;
        takeCachedPageCanvas(documentId, cacheKey, offscreen, cssWidth, cssHeight);
        setRendered(true);

        textLayerTimer = setTimeout(() => {
          void mountTextLayer(pdfjs, page, cssViewport).catch((err) => {
            if (!cancelled && !isCancelledPdfError(err)) {
              console.error(`[PdfPageCanvas] TextLayer error:`, err);
            }
          });
        }, 16);
      } catch (error) {
        if (!cancelled && !isCancelledPdfError(error)) {
          console.error(
            `[PdfPageCanvas] Failed rendering page ${pageNumber}:`,
            error,
          );
        }
      }
    }

    const hasCacheHit = Boolean(getCachedPageCanvas(cacheKey));
    const distFromCurrent = Math.abs(
      pageNumber - useReaderStore.getState().currentPage,
    );
    const staggerMs =
      hasCacheHit || distFromCurrent === 0
        ? 0
        : Math.min(320, distFromCurrent * 200);

    if (staggerMs === 0) {
      void renderPage();
    } else {
      startTimer = setTimeout(() => {
        void renderPage();
      }, staggerMs);
    }

    return () => {
      cancelled = true;
      if (startTimer) clearTimeout(startTimer);
      if (textLayerTimer) clearTimeout(textLayerTimer);
      if (activeRenderTask) activeRenderTask.cancel();
      if (activeTextLayer) activeTextLayer.cancel();
      if (activeOffscreen) {
        activeOffscreen.width = 0;
        activeOffscreen.height = 0;
        activeOffscreen = null;
      }
    };
  }, [
    documentId,
    pdfDoc,
    pageNumber,
    cssWidth,
    cssHeight,
    scale,
    onMeasureNativeSize,
  ]);

  const commitDraftMarkup = useCallback(
    (
      draft: SelectionDraft,
      color: string,
      style: TextMarkupStyle,
      openNoteEditor = false,
    ) => {
      const created = createAnnotation({
        documentId,
        userId,
        pageNumber: draft.pageNumber,
        type: 'highlight',
        color,
        quoteText: draft.quoteText,
        payload: {
          kind: 'highlight',
          style,
          rects: draft.rects,
        },
      });

      window.getSelection()?.removeAllRanges();
      setSelectionDraft(null);

      if (openNoteEditor) {
        setOpenNoteForId(created.id);
        onSelectAnnotation(created.id);
      } else {
        setOpenNoteForId(null);
      }
    },
    [createAnnotation, documentId, onSelectAnnotation, userId],
  );

  const hitTestExistingHighlight = useCallback(
    (clientX: number, clientY: number): AnnotationRecord | null => {
      const container = pageContainerRef.current;
      if (!container) return null;

      const normPoint = clientPointToNormalized(
        clientX,
        clientY,
        container.getBoundingClientRect(),
      );
      if (!normPoint) return null;

      const storeState = useAnnotationsStore.getState();
      const pageIds = storeState.byPage[pageNumber] ?? [];
      const pageHighlights: AnnotationRecord[] = [];
      for (const id of pageIds) {
        const rec = storeState.byId[id];
        if (rec && rec.deletedAt === null && rec.payload.kind === 'highlight') {
          pageHighlights.push(rec);
        }
      }

      const padding = isTouchDevice ? 0.012 : 0.004;
      return hitTestHighlightAnnotations(normPoint, pageHighlights, padding);
    },
    [isTouchDevice, pageNumber],
  );

  /**
   * Deterministic Tap-vs-Drag coordinator:
   * - Single tap/click (< tapSlop movement, detail <= 1) prioritizes highlight hit-testing
   *   so tapping ANY highlight ALWAYS opens AnnotationPopover reliably.
   * - Dragging (>= tapSlop) or double/triple-click opens SelectionPopover or instant markup.
   */
  const finalizePointerInteraction = useCallback(
    (clientX: number, clientY: number, dragDistance: number, clickCount: number) => {
      if (!textInteractionEnabled) return;

      const tapSlop = isTouchDevice ? 14 : 6;
      const isSingleTap = dragDistance < tapSlop && clickCount <= 1;

      if (isSingleTap) {
        const hit = hitTestExistingHighlight(clientX, clientY);
        if (hit) {
          // Clear any accidental 1-character tap selection so AnnotationPopover never gets hijacked
          window.getSelection()?.removeAllRanges();
          setSelectionDraft(null);
          setOpenNoteForId(null);
          onSelectAnnotation(hit.id);
          return;
        }
      }

      const draft = extractSelectionDraftForPage();
      if (draft) {
        onSelectAnnotation(null);
        setOpenNoteForId(null);

        if (activeTool === 'highlight') {
          commitDraftMarkup(draft, activeHighlightColor, activeMarkupStyle, false);
        } else {
          setSelectionDraft(draft);
        }
        return;
      }

      // Empty space click: clear popovers
      setSelectionDraft(null);
      setOpenNoteForId(null);
      onSelectAnnotation(null);
    },
    [
      activeHighlightColor,
      activeMarkupStyle,
      activeTool,
      commitDraftMarkup,
      extractSelectionDraftForPage,
      hitTestExistingHighlight,
      isTouchDevice,
      onSelectAnnotation,
      textInteractionEnabled,
    ],
  );

  const handleTextLayerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!textInteractionEnabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      const textContainer = textLayerRef.current;
      if (!textContainer) return;

      pointerDownRef.current = {
        x: event.clientX,
        y: event.clientY,
        active: true,
      };

      textContainer.classList.add('selecting');
      const end = textContainer.querySelector<HTMLDivElement>('.endOfContent');
      end?.classList.add('active');
    },
    [textInteractionEnabled],
  );

  useEffect(() => {
    const clearSelectingUi = () => {
      const textContainer = textLayerRef.current;
      if (!textContainer) return;
      textContainer.classList.remove('selecting');
      const end = textContainer.querySelector<HTMLDivElement>('.endOfContent');
      end?.classList.remove('active');
    };

    const onWindowPointerUp = (event: PointerEvent) => {
      if (!pointerDownRef.current.active) return;
      const start = pointerDownRef.current;
      pointerDownRef.current = { x: 0, y: 0, active: false };
      clearSelectingUi();

      const dragDistance = Math.hypot(
        event.clientX - start.x,
        event.clientY - start.y,
      );
      const clickCount = event.detail ?? 1;

      requestAnimationFrame(() => {
        finalizePointerInteraction(
          event.clientX,
          event.clientY,
          dragDistance,
          clickCount,
        );
      });
    };

    // CRITICAL ANDROID FIX: pointercancel happens when OS starts native text selection or scroll.
    // ONLY reset flags — NEVER clear or finalize selection!
    const onWindowPointerCancel = () => {
      if (!pointerDownRef.current.active) return;
      pointerDownRef.current = { x: 0, y: 0, active: false };
      clearSelectingUi();
    };

    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  }, [finalizePointerInteraction]);

  const handleCopyText = useCallback((text: string) => {
    if (!text) return;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => toast.success('Quote copied to clipboard'))
      .catch(() => toast.error('Clipboard access unavailable'));
  }, []);

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    const hasFiles = Array.from(event.dataTransfer.types).includes('Files');
    if (!hasFiles) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setIsDragOverImage(true);
  };

  const handleDragLeave = () => {
    setIsDragOverImage(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setIsDragOverImage(false);
    const file = Array.from(event.dataTransfer.files).find((f) =>
      f.type.startsWith('image/'),
    );
    if (!file) return;

    event.preventDefault();
    event.stopPropagation();

    const container = pageContainerRef.current;
    const dropPoint = container
      ? clientPointToNormalized(
          event.clientX,
          event.clientY,
          container.getBoundingClientRect(),
        ) ?? undefined
      : undefined;

    onDropImageFile(pageNumber, file, pageAspectRatio, dropPoint);
  };

  return (
    <div
      ref={pageContainerRef}
      data-page-number={pageNumber}
      onMouseEnter={() => onHoverPage?.(pageNumber, pageAspectRatio)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative mx-auto"
      style={{
        width: `${cssWidth}px`,
        height: `${cssHeight}px`,
      }}
    >
      <div
        className={cn(
          'relative isolate h-full w-full overflow-hidden rounded-[3px] transition-shadow duration-200',
          theme.pageFrame,
          isDragOverImage && 'ring-2 ring-sky-400',
        )}
      >
        {/* Layer 1 (z-10): PDF Canvas — ONLY element receiving OLED/Sepia filter */}
        <canvas
          ref={canvasRef}
          data-testid={`pdf-canvas-${pageNumber}`}
          className={cn(
            'relative z-10 block select-none transition-opacity duration-150',
            canvasFilterClass,
            rendered ? 'opacity-100' : 'opacity-0',
          )}
        />

        {!rendered && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <span className="font-mono text-xs opacity-40">
              Page {pageNumber}…
            </span>
          </div>
        )}

        {/* Layer 2 (z-20/z-21): Direct sibling Highlight, Underline & Strikethrough Layer */}
        <HighlightLayer
          pageNumber={pageNumber}
          themeMode={themeMode}
          selectedAnnotationId={selectedAnnotationId}
          interactive={textInteractionEnabled}
          onSelectAnnotation={(id) => {
            setSelectionDraft(null);
            setOpenNoteForId(null);
            onSelectAnnotation(id);
          }}
        />

        {/* Layer 3 (z-30): PDF.js Selectable TextLayer (suppresses Android context menu overlap) */}
        <div
          ref={textLayerRef}
          onPointerDown={handleTextLayerPointerDown}
          onContextMenu={(e) => {
            if (isTouchDevice) e.preventDefault();
          }}
          className={cn(
            'lumina-text-layer textLayer',
            !textInteractionEnabled && 'pointer-events-none select-none',
          )}
        />

        {/* Layer 4 (z-40): Un-Inverted Pasted Image Overlay Layer */}
        <div
          data-layer="image-overlay"
          className="pointer-events-none absolute inset-0 z-40"
        >
          <ImageOverlayLayer
            documentId={documentId}
            pageNumber={pageNumber}
            pageWidth={cssWidth}
            pageHeight={cssHeight}
            selectedAnnotationId={selectedAnnotationId}
            interactive={imageInteractionEnabled}
            onSelectAnnotation={onSelectAnnotation}
            onOpenNoteDrawer={onOpenNoteDrawer}
          />
        </div>

        {/* Layer 4.5 (z-[45]): Formula / Area Box Highlight Tool (`A`) */}
        <AreaHighlightLayer
          documentId={documentId}
          userId={userId}
          pageNumber={pageNumber}
          active={!isPanningMode && activeTool === 'area'}
          activeColor={activeHighlightColor}
          onCreated={(id) => onSelectAnnotation(id)}
        />

        {/* Layer 5 (z-50): Pressure-Aware Vector Ink & Stroke Eraser SVG Layer */}
        <div
          data-layer="ink-overlay"
          className="pointer-events-none absolute inset-0 z-50"
        >
          <InkLayer
            documentId={documentId}
            userId={userId}
            pageNumber={pageNumber}
            pageWidth={cssWidth}
            pageHeight={cssHeight}
            activeTool={isPanningMode ? 'pan' : activeTool}
            activeInkColor={activeInkColor}
            activeInkWidth={activeInkWidth}
          />
        </div>

        {isDragOverImage && (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-sky-500/10 backdrop-blur-[1px]">
            <span className="rounded-lg border border-sky-400/70 bg-zinc-950/90 px-3 py-1.5 font-mono text-xs text-sky-300">
              Drop image onto page {pageNumber}
            </span>
          </div>
        )}
      </div>

      {/* Selection Popover (floats on laptop; docks thumb-reachable above bottom bar on phones!) */}
      {selectionDraft && (
        <SelectionPopover
          draft={selectionDraft}
          activeColor={activeHighlightColor}
          activeStyle={activeMarkupStyle}
          dockedMobile={isTouchDevice}
          onStyleChange={onChangeMarkupStyle}
          onApplyMarkup={(color, style, openNote) =>
            commitDraftMarkup(selectionDraft, color, style, openNote)
          }
          onCopyText={(quote) => {
            handleCopyText(quote);
            window.getSelection()?.removeAllRanges();
            setSelectionDraft(null);
          }}
          onDismiss={() => {
            window.getSelection()?.removeAllRanges();
            setSelectionDraft(null);
          }}
        />
      )}

      {/* Per-UUID Annotation Popover */}
      {selectedAnnotation &&
        selectedAnnotation.payload.kind === 'highlight' &&
        !selectionDraft && (
          <AnnotationPopover
            annotation={selectedAnnotation}
            dockedMobile={isTouchDevice}
            initiallyOpenNote={openNoteForId === selectedAnnotation.id}
            onRecolor={(id, hex) => updateAnnotation(id, { color: hex })}
            onChangeStyle={(id, nextStyle) => {
              if (selectedAnnotation.payload.kind !== 'highlight') return;
              updateAnnotation(id, {
                payload: {
                  ...selectedAnnotation.payload,
                  style: nextStyle,
                },
              });
            }}
            onSaveNote={(id, markdown) => {
              updateAnnotation(id, { noteMarkdown: markdown });
              toast.success(markdown ? 'Margin note saved' : 'Note cleared');
            }}
            onDelete={(id) => {
              softDeleteAnnotation(id);
              onSelectAnnotation(null);
              setOpenNoteForId(null);
            }}
            onCopyQuote={handleCopyText}
            onClose={() => {
              onSelectAnnotation(null);
              setOpenNoteForId(null);
            }}
          />
        )}
    </div>
  );
});