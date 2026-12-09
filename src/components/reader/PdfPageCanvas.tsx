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
import { useVisualViewportScale } from '@/lib/hooks/useVisualViewportScale';
import {
  clientPointToNormalized,
  domRectsToNormalized,
  getLeafTextClientRects,
  hitTestHighlightAnnotations,
} from '@/lib/pdf/normalizeCoords';
import {
  DESKTOP_MAX_CANVAS_PIXELS,
  getPdfJs,
  MOBILE_MAX_CANVAS_PIXELS,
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
  const touchSelectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const visualViewportScale = useVisualViewportScale(isTouchDevice);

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
    activeTool === 'select' || activeTool === 'highlight';
  const imageInteractionEnabled =
    activeTool === 'select' ||
    activeTool === 'highlight' ||
    activeTool === 'image';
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

  // On Android/iOS touchscreens, adjusting OS selection handles fires `selectionchange`
  // without firing pointerup on TextLayer. Sync cleanly with a 180ms debounce!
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
        const draft = extractSelectionDraftForPage();
        if (draft) {
          onSelectAnnotation(null);
          setOpenNoteForId(null);
          setSelectionDraft(draft);
        }
      }, 180);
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

  // Hi-DPI Canvas + Priority Staggered Render Pipeline (crisp on phones & pinch-zoom, fast on A3)
  useEffect(() => {
    let cancelled = false;
    let activeRenderTask: RenderTask | null = null;
    let activeTextLayer: PdfTextLayerInstance | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let textLayerTimer: ReturnType<typeof setTimeout> | null = null;

    const distFromCurrent = Math.abs(
      pageNumber - useReaderStore.getState().currentPage,
    );
    const staggerMs = distFromCurrent === 0 ? 0 : Math.min(220, distFromCurrent * 110);

    async function renderPage() {
      const canvas = canvasRef.current;
      const textContainer = textLayerRef.current;
      if (!canvas || !textContainer || cancelled) return;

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
        const cssW = Math.max(1, Math.round(cssViewport.width));
        const cssH = Math.max(1, Math.round(cssViewport.height));

        const basePixels = cssW * cssH;
        const maxPixels = isTouchDevice
          ? visualViewportScale > 1.15
            ? 8_500_000
            : MOBILE_MAX_CANVAS_PIXELS
          : DESKTOP_MAX_CANVAS_PIXELS;
        const budgetDpr = Math.sqrt(maxPixels / basePixels);
        const hardwareDpr = window.devicePixelRatio || 1;

        // Exact hardware OLED pixel alignment * pinch-zoom factor (zero bilinear fuzz!)
        const targetDpr = isTouchDevice
          ? hardwareDpr * visualViewportScale
          : Math.max(hardwareDpr, 2);
        const dpr = Math.max(1, Math.min(targetDpr, 4.5, budgetDpr));

        // Rasterize at full physical scale so PDF.js subdivides curves & hints fonts crisply
        const renderViewport = page.getViewport({ scale: scale * dpr });

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || cancelled) return;

        canvas.width = Math.max(1, Math.round(renderViewport.width));
        canvas.height = Math.max(1, Math.round(renderViewport.height));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        activeRenderTask = page.render({
          canvasContext: ctx,
          viewport: renderViewport,
        });

        await activeRenderTask.promise;
        if (cancelled) return;

        setRendered(true);

        textLayerTimer = setTimeout(() => {
          void (async () => {
            if (cancelled) return;
            try {
              const textContent = await page.getTextContent();
              if (cancelled) return;

              textContainer.replaceChildren();
              textContainer.style.width = `${cssW}px`;
              textContainer.style.height = `${cssH}px`;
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
            } catch (err) {
              if (!cancelled && !isCancelledPdfError(err)) {
                console.error(
                  `[PdfPageCanvas] TextLayer failed on page ${pageNumber}:`,
                  err,
                );
              }
            }
          })();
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
    };
  }, [
    isTouchDevice,
    pdfDoc,
    pageNumber,
    scale,
    visualViewportScale,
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

      const padding = isTouchDevice ? 0.01 : 0.004;
      return hitTestHighlightAnnotations(normPoint, pageHighlights, padding);
    },
    [isTouchDevice, pageNumber],
  );

  /**
   * Deterministic Tap-vs-Drag coordinator:
   * - Single tap/click (< 6px movement, detail <= 1) prioritizes highlight hit-testing
   *   so tapping ANY highlight ALWAYS opens AnnotationPopover reliably.
   * - Dragging (>= 6px) or double/triple-click opens SelectionPopover or instant markup.
   */
  const finalizePointerInteraction = useCallback(
    (clientX: number, clientY: number, dragDistance: number, clickCount: number) => {
      if (!textInteractionEnabled) return;

      const isSingleTap = dragDistance < 6 && clickCount <= 1;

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
      if (end) {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target !== textContainer &&
          !target.classList.contains('endOfContent')
        ) {
          end.style.top = `${target.offsetTop}px`;
        }
        end.classList.add('active');
      }
    },
    [textInteractionEnabled],
  );

  const handleTextLayerPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pointerDownRef.current.active) return;
      const textContainer = textLayerRef.current;
      const target = event.target;
      if (
        !textContainer ||
        !(target instanceof HTMLElement) ||
        target === textContainer ||
        target.classList.contains('endOfContent')
      ) {
        return;
      }
      const end = textContainer.querySelector<HTMLDivElement>('.endOfContent');
      if (end) {
        end.style.top = `${target.offsetTop}px`;
      }
    },
    [],
  );

  useEffect(() => {
    const onWindowPointerUp = (event: PointerEvent) => {
      if (!pointerDownRef.current.active) return;
      const start = pointerDownRef.current;
      pointerDownRef.current = { x: 0, y: 0, active: false };

      const textContainer = textLayerRef.current;
      if (textContainer) {
        textContainer.classList.remove('selecting');
        const end =
          textContainer.querySelector<HTMLDivElement>('.endOfContent');
        if (end) {
          end.classList.remove('active');
          end.style.top = '';
        }
      }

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

    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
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
          onPointerMove={handleTextLayerPointerMove}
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
          active={activeTool === 'area'}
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
            activeTool={activeTool}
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