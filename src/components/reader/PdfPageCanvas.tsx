'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type {
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import { toast } from 'sonner';
import { AnnotationPopover } from '@/components/reader/AnnotationPopover';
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
  hitTestHighlightAnnotations,
} from '@/lib/pdf/normalizeCoords';
import {
  getPdfJs,
  MAX_RENDER_DPR,
  type PageNativeSize,
  type PdfJsLib,
} from '@/lib/pdf/pdfWorker';
import {
  getCanvasThemeFilterClass,
  READER_THEMES,
} from '@/lib/pdf/readerTheme';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import type {
  AnnotationRecord,
  NormalizedPoint,
  ReaderTool,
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
  activeHighlightColor: string;
  activeInkColor: string;
  activeInkWidth: number;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (annotationId: string | null) => void;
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
  activeHighlightColor,
  activeInkColor,
  activeInkWidth,
  selectedAnnotationId,
  onSelectAnnotation,
  onOpenNoteDrawer,
  onDropImageFile,
  onHoverPage,
  onMeasureNativeSize,
}: PdfPageCanvasProps) {
  const pageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const isSelectingTextRef = useRef(false);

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
    };
  }, []);

  useEffect(() => {
    if (!selectionDraft) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionDraft(null);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () =>
      document.removeEventListener('selectionchange', onSelectionChange);
  }, [selectionDraft]);

  useEffect(() => {
    let cancelled = false;
    let activeRenderTask: RenderTask | null = null;
    let activeTextLayer: PdfTextLayerInstance | null = null;

    async function renderPage() {
      const canvas = canvasRef.current;
      const textContainer = textLayerRef.current;
      if (!canvas || !textContainer) return;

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

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_RENDER_DPR);

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || cancelled) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        activeRenderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });

        await activeRenderTask.promise;
        if (cancelled) return;

        setRendered(true);

        const textContent = await page.getTextContent();
        if (cancelled) return;

        textContainer.replaceChildren();
        textContainer.style.setProperty('--scale-factor', String(viewport.scale));
        textContainer.style.setProperty(
          '--total-scale-factor',
          String(viewport.scale),
        );

        activeTextLayer = new pdfjs.TextLayer({
          textContentSource: textContent,
          container: textContainer,
          viewport,
        });

        await activeTextLayer.render();
        if (cancelled) return;

        // Append Mozilla endOfContent anchor so dragging across line gaps stays rock-steady
        const endOfContent = document.createElement('div');
        endOfContent.className = 'endOfContent';
        textContainer.append(endOfContent);
      } catch (error) {
        if (!cancelled && !isCancelledPdfError(error)) {
          console.error(
            `[PdfPageCanvas] Failed rendering page ${pageNumber}:`,
            error,
          );
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (activeRenderTask) {
        activeRenderTask.cancel();
      }
      if (activeTextLayer) {
        activeTextLayer.cancel();
      }
    };
  }, [pdfDoc, pageNumber, scale, onMeasureNativeSize]);

  const commitDraftHighlight = useCallback(
    (draft: SelectionDraft, color: string, openNoteEditor = false) => {
      const created = createAnnotation({
        documentId,
        userId,
        pageNumber: draft.pageNumber,
        type: 'highlight',
        color,
        quoteText: draft.quoteText,
        payload: {
          kind: 'highlight',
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

  const finalizePointerSelection = useCallback(
    (clientX: number, clientY: number) => {
      if (!textInteractionEnabled) return;
      const container = pageContainerRef.current;
      if (!container) return;

      const pageRect = container.getBoundingClientRect();
      const selection = window.getSelection();

      // Case 1: Active text selection (drag, double-click word, or triple-click line)
      if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const quoteText = selection.toString().replace(/\s+/g, ' ').trim();

        if (quoteText.length > 0) {
          const clientRects = Array.from(range.getClientRects());
          const normalizedRects = domRectsToNormalized(clientRects, pageRect);

          if (normalizedRects.length > 0) {
            const draft: SelectionDraft = {
              pageNumber,
              rects: normalizedRects,
              quoteText,
            };

            onSelectAnnotation(null);
            setOpenNoteForId(null);

            if (activeTool === 'highlight') {
              commitDraftHighlight(draft, activeHighlightColor, false);
            } else {
              setSelectionDraft(draft);
            }
            return;
          }
        }
      }

      // Case 2: Non-drag click — hit-test highlights in reverse z-order
      setSelectionDraft(null);
      const normPoint = clientPointToNormalized(clientX, clientY, pageRect);
      if (!normPoint) return;

      const storeState = useAnnotationsStore.getState();
      const pageIds = storeState.byPage[pageNumber] ?? [];
      const pageHighlights: AnnotationRecord[] = [];
      for (const id of pageIds) {
        const rec = storeState.byId[id];
        if (rec && rec.deletedAt === null && rec.payload.kind === 'highlight') {
          pageHighlights.push(rec);
        }
      }

      const hit = hitTestHighlightAnnotations(normPoint, pageHighlights);
      if (hit) {
        setOpenNoteForId(null);
        onSelectAnnotation(hit.id);
      } else {
        setOpenNoteForId(null);
        onSelectAnnotation(null);
      }
    },
    [
      activeHighlightColor,
      activeTool,
      commitDraftHighlight,
      onSelectAnnotation,
      pageNumber,
      textInteractionEnabled,
    ],
  );

  // Activate endOfContent boundary anchor on drag start inside TextLayer
  const handleTextLayerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!textInteractionEnabled || event.button !== 0) return;
      const textContainer = textLayerRef.current;
      if (!textContainer) return;

      isSelectingTextRef.current = true;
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

  // Dynamically track current hovered line so upward & downward drags stay anchored
  const handleTextLayerPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isSelectingTextRef.current) return;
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

  // Listen on window so releasing mouse past the page margin STILL commits smoothly
  useEffect(() => {
    const onWindowPointerUp = (event: PointerEvent) => {
      if (!isSelectingTextRef.current) return;
      isSelectingTextRef.current = false;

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

      requestAnimationFrame(() => {
        finalizePointerSelection(event.clientX, event.clientY);
      });
    };

    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, [finalizePointerSelection]);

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
          'relative h-full w-full overflow-hidden rounded-[3px] transition-shadow duration-200',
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
              Rendering page {pageNumber}…
            </span>
          </div>
        )}

        {/* Layer 2 (z-20): Independent UUID Highlight Layer */}
        <div className="pointer-events-none absolute inset-0 z-20">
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
        </div>

        {/* Layer 3 (z-30): PDF.js Selectable TextLayer with endOfContent anchor */}
        <div
          ref={textLayerRef}
          onPointerDown={handleTextLayerPointerDown}
          onPointerMove={handleTextLayerPointerMove}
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

      {/* Unclipped Floating Popovers */}
      {selectionDraft && (
        <SelectionPopover
          draft={selectionDraft}
          activeColor={activeHighlightColor}
          onHighlight={(color, openNote) =>
            commitDraftHighlight(selectionDraft, color, openNote)
          }
          onCopyText={(quote) => {
            handleCopyText(quote);
            window.getSelection()?.removeAllRanges();
            setSelectionDraft(null);
          }}
        />
      )}

      {selectedAnnotation &&
        selectedAnnotation.payload.kind === 'highlight' &&
        !selectionDraft && (
          <AnnotationPopover
            annotation={selectedAnnotation}
            initiallyOpenNote={openNoteForId === selectedAnnotation.id}
            onRecolor={(id, hex) => updateAnnotation(id, { color: hex })}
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