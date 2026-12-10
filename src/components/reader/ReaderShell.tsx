'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
} from 'pdfjs-dist/types/src/display/api';
import 'pdfjs-dist/web/pdf_viewer.css';
import {
  AlertCircle,
  ArrowLeft,
  Cloud,
  Database,
  Download,
  Loader2,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CommandPalette } from '@/components/library/CommandPalette';
import { ExportPdfModal } from '@/components/reader/ExportPdfModal';
import { FloatingToolbar } from '@/components/reader/FloatingToolbar';
import { LeftNavigationRail } from '@/components/reader/LeftNavigationRail';
import { MarginNotesDrawer } from '@/components/reader/MarginNotesDrawer';
import {
  VirtualPdfViewport,
  type VirtualPdfViewportHandle,
} from '@/components/reader/VirtualPdfViewport';
import { getLuminaDb } from '@/lib/db/dexie';
import {
  scheduleSyncFlush,
  syncDocumentAndSubscribeRealtime,
} from '@/lib/db/syncEngine';
import { useIsTouchDevice } from '@/lib/hooks/useIsTouchDevice';
import { ingestStudyImage } from '@/lib/pdf/imagePipeline';
import { clearDocumentRenderCache } from '@/lib/pdf/pageRenderCache';
import {
  createPdfLoadingTask,
  resolvePdfOutline,
  type OutlineNode,
  type PageNativeSize,
} from '@/lib/pdf/pdfWorker';
import { READER_THEMES } from '@/lib/pdf/readerTheme';
import { getAppMode } from '@/lib/supabase/config';
import { cn } from '@/lib/utils';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import { useReaderStore } from '@/store/useReaderStore';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_USER_ID,
  type DocumentRecord,
  type NormalizedPoint,
  type ThemeMode,
} from '@/types/domain';

interface ReaderShellProps {
  docId: string;
  targetPage?: number | null;
  targetAnnotationId?: string | null;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function ReaderShell({
  docId,
  targetPage = null,
  targetAnnotationId = null,
}: ReaderShellProps) {
  const appMode = getAppMode();
  const isTouchDevice = useIsTouchDevice();
  const viewportRef = useRef<VirtualPdfViewportHandle | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const hoveredPageRef = useRef<{ pageNumber: number; aspectRatio: number }>({
    pageNumber: 1,
    aspectRatio: 612 / 792,
  });
  const saveStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tuckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolbarHoveredRef = useRef(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [docRecord, setDocRecord] = useState<DocumentRecord | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [defaultPageSize, setDefaultPageSize] = useState<PageNativeSize>({
    width: 612,
    height: 792,
  });
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [initialPage, setInitialPage] = useState(1);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toolbarTucked, setToolbarTucked] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);

  const {
    activeTool,
    activeMarkupStyle,
    activeHighlightColor,
    activeInkColor,
    activeInkWidth,
    selectedAnnotationId,
    currentPage,
    totalPages,
    zoomLevel,
    themeMode,
    leftRailOpen,
    notesDrawerOpen,
    setActiveDocumentId,
    setActiveTool,
    setActiveMarkupStyle,
    setActiveHighlightColor,
    setActiveInkColor,
    setActiveInkWidth,
    setSelectedAnnotationId,
    setCurrentPage,
    setTotalPages,
    setZoomLevel,
    setThemeMode,
    toggleLeftRail,
    toggleNotesDrawer,
  } = useReaderStore();

  const hydrateDocumentAnnotations = useAnnotationsStore(
    (s) => s.hydrateDocument,
  );
  const createAnnotation = useAnnotationsStore((s) => s.createAnnotation);
  const updateAnnotation = useAnnotationsStore((s) => s.updateAnnotation);
  const softDeleteAnnotation = useAnnotationsStore(
    (s) => s.softDeleteAnnotation,
  );
  const applyRemoteDelta = useAnnotationsStore((s) => s.applyRemoteDelta);
  const canUndo = useAnnotationsStore((s) => s.undoStack.length > 0);
  const canRedo = useAnnotationsStore((s) => s.redoStack.length > 0);
  const undoAnnotation = useAnnotationsStore((s) => s.undo);
  const redoAnnotation = useAnnotationsStore((s) => s.redo);

  const effectiveUserId = docRecord?.userId ?? LOCAL_DEMO_USER_ID;

  // Debounced cross-device reading_state persistence (Dexie + Sync Queue)
  const scheduleReadingStatePersist = useCallback(
    (patch: {
      page?: number;
      scrollRatio?: number;
      zoom?: number;
      theme?: ThemeMode;
    }) => {
      if (saveStateTimerRef.current) {
        clearTimeout(saveStateTimerRef.current);
      }
      saveStateTimerRef.current = setTimeout(() => {
        void (async () => {
          const db = getLuminaDb();
          const state = useReaderStore.getState();
          const existing = await db.readingStates
            .where('documentId')
            .equals(docId)
            .first();
          const now = new Date().toISOString();

          const nextState = {
            id: existing?.id ?? crypto.randomUUID(),
            documentId: docId,
            userId: docRecord?.userId ?? existing?.userId ?? LOCAL_DEMO_USER_ID,
            currentPage: patch.page ?? state.currentPage,
            scrollRatio:
              patch.scrollRatio ?? viewportRef.current?.getScrollRatio() ?? 0,
            zoomLevel: patch.zoom ?? state.zoomLevel,
            themeMode: patch.theme ?? state.themeMode,
            updatedAt: now,
          };

          await db.transaction(
            'rw',
            db.readingStates,
            db.syncQueue,
            async () => {
              await db.readingStates.put(nextState);
              await db.syncQueue.add({
                entityType: 'reading_state',
                entityId: nextState.id,
                documentId: docId,
                operation: 'upsert',
                payload: nextState as unknown as Record<string, unknown>,
                retryCount: 0,
                createdAt: now,
              });
            },
          );

          scheduleSyncFlush(400);
        })();
      }, 800);
    },
    [docId, docRecord?.userId],
  );

  useEffect(() => {
    return () => {
      if (saveStateTimerRef.current) clearTimeout(saveStateTimerRef.current);
      if (tuckTimerRef.current) clearTimeout(tuckTimerRef.current);
    };
  }, []);

  // Load document metadata, reading state, annotations, and immutable PDF stream
  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let loadedDoc: PDFDocumentProxy | null = null;
    let activeBlobUrl: string | null = null;

    setActiveDocumentId(docId);
    setStatus('loading');
    setErrorMessage(null);

    async function load() {
      try {
        const db = getLuminaDb();
        const [record, savedState] = await Promise.all([
          db.documents.get(docId),
          db.readingStates.where('documentId').equals(docId).first(),
          hydrateDocumentAnnotations(docId),
        ]);

        if (cancelled) return;
        if (!record) {
          throw new Error(`Document "${docId}" was not found in local library.`);
        }

        setDocRecord(record);

        const resolvedInitialPage =
          targetPage && targetPage >= 1
            ? targetPage
            : (savedState?.currentPage ?? 1);

        if (savedState) {
          setThemeMode(savedState.themeMode);
          setZoomLevel(savedState.zoomLevel);
        }
        setCurrentPage(resolvedInitialPage);
        setInitialPage(resolvedInitialPage);
        if (targetAnnotationId) {
          setSelectedAnnotationId(targetAnnotationId);
        }

        // Prefer zero-copy local IndexedDB Blob URL; otherwise stream via zero-trust R2 Range Requests
        let pdfSource:
          | { type: 'blobUrl'; url: string }
          | { type: 'url'; url: string }
          | null = null;

        if (record.localPdfBlobKey) {
          const blobRecord = await db.localBlobs.get(record.localPdfBlobKey);
          if (cancelled) return;
          if (blobRecord) {
            activeBlobUrl = URL.createObjectURL(blobRecord.blob);
            pdfSource = { type: 'blobUrl', url: activeBlobUrl };
          }
        }

        if (!pdfSource && appMode === 'cloud') {
          const presignRes = await fetch('/api/storage/presign-read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ documentId: docId }),
          });
          if (cancelled) return;
          if (!presignRes.ok) {
            throw new Error(
              'Unable to authorize Cloudflare R2 PDF stream. Please sign in.',
            );
          }
          const { url } = (await presignRes.json()) as { url?: string };
          if (url) {
            pdfSource = { type: 'url', url };
          }
        }

        if (!pdfSource) {
          throw new Error('PDF binary is unavailable locally or in cloud storage.');
        }

        if (cancelled) return;

        loadingTask = await createPdfLoadingTask(pdfSource);
        loadedDoc = await loadingTask.promise;

        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }

        const firstPage = await loadedDoc.getPage(1);
        const firstViewport = firstPage.getViewport({ scale: 1 });

        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }

        const nativeSize = {
          width: firstViewport.width,
          height: firstViewport.height,
        };
        setDefaultPageSize(nativeSize);
        hoveredPageRef.current = {
          pageNumber: resolvedInitialPage,
          aspectRatio: nativeSize.width / Math.max(1, nativeSize.height),
        };
        setTotalPages(loadedDoc.numPages);
        setOutline([]);
        setPdfDoc(loadedDoc);
        setStatus('ready');

        // Resolve PDF Table of Contents asynchronously in the background
        void resolvePdfOutline(loadedDoc)
          .then((extractedOutline) => {
            if (!cancelled) setOutline(extractedOutline);
          })
          .catch(() => {});
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to open PDF document.',
          );
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
      setPdfDoc(null);
      clearDocumentRenderCache(docId);
      const urlToRevoke = activeBlobUrl;
      const revoke = () => {
        if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
      };
      if (loadedDoc) {
        void loadedDoc.destroy().finally(revoke);
      } else if (loadingTask) {
        void loadingTask.destroy().finally(revoke);
      } else {
        revoke();
      }
    };
  }, [
    appMode,
    docId,
    hydrateDocumentAnnotations,
    setActiveDocumentId,
    setCurrentPage,
    setSelectedAnnotationId,
    setThemeMode,
    setTotalPages,
    setZoomLevel,
    targetAnnotationId,
    targetPage,
  ]);

  // Subscribe to cross-device Supabase Realtime deltas in Cloud Mode
  useEffect(() => {
    if (status !== 'ready' || appMode !== 'cloud') return;
    let cleanup: (() => void) | null = null;
    let active = true;

    void syncDocumentAndSubscribeRealtime({
      documentId: docId,
      onRemoteAnnotation: (record) => {
        if (active) applyRemoteDelta(record);
      },
      onRemoteReadingState: (remoteState) => {
        if (!active) return;
        const localPage = useReaderStore.getState().currentPage;
        if (remoteState.currentPage !== localPage) {
          toast.info(`Synced reading position: Page ${remoteState.currentPage}`, {
            action: {
              label: 'Jump',
              onClick: () => {
                setCurrentPage(remoteState.currentPage);
                viewportRef.current?.scrollToPage(remoteState.currentPage);
              },
            },
          });
        }
      },
    }).then((unsub) => {
      if (active) {
        cleanup = unsub;
      } else {
        unsub();
      }
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [appMode, applyRemoteDelta, docId, setCurrentPage, status]);

  const handleInsertImageOnPage = useCallback(
    async (
      pageNumber: number,
      file: File,
      pageAspectRatio: number,
      dropPoint?: NormalizedPoint,
    ) => {
      try {
        const { payload } = await ingestStudyImage({
          file,
          documentId: docId,
          userId: effectiveUserId,
          pageAspectRatio,
          centerPoint: dropPoint,
        });

        const created = createAnnotation({
          documentId: docId,
          userId: effectiveUserId,
          pageNumber,
          type: 'image',
          color: '#38bdf8',
          payload,
        });

        setSelectedAnnotationId(created.id);
        setActiveTool('select');
        scheduleSyncFlush(400);
        toast.success(`Inserted WebP image on page ${pageNumber}`);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Failed to insert image',
        );
      }
    },
    [
      createAnnotation,
      docId,
      effectiveUserId,
      setActiveTool,
      setSelectedAnnotationId,
    ],
  );

  const handleDropImageFile = useCallback(
    (
      page: number,
      file: File,
      aspect: number,
      dropPt?: NormalizedPoint,
    ) => {
      void handleInsertImageOnPage(page, file, aspect, dropPt);
    },
    [handleInsertImageOnPage],
  );

  const handleHoverPage = useCallback(
    (pageNumber: number, aspectRatio: number) => {
      hoveredPageRef.current = { pageNumber, aspectRatio };
    },
    [],
  );

  // Global Ctrl/Cmd + V image paste anywhere in the reader
  useEffect(() => {
    if (status !== 'ready') return;

    const onPaste = (event: ClipboardEvent) => {
      if (isEditableEventTarget(event.target)) return;
      const items = event.clipboardData?.items;
      if (!items) return;

      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          event.preventDefault();
          const targetPageNum =
            hoveredPageRef.current.pageNumber ||
            useReaderStore.getState().currentPage;
          const aspect =
            hoveredPageRef.current.aspectRatio ||
            defaultPageSize.width / Math.max(1, defaultPageSize.height);
          void handleInsertImageOnPage(targetPageNum, file, aspect);
          return;
        }
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [defaultPageSize.height, defaultPageSize.width, handleInsertImageOnPage, status]);

  const handleTriggerImagePicker = useCallback(() => {
    imageInputRef.current?.click();
  }, []);

  const handleScrollActivity = useCallback(() => {
    if (isTouchDevice) return;
    if (!toolbarHoveredRef.current) {
      setToolbarTucked(true);
    }
    if (tuckTimerRef.current) {
      clearTimeout(tuckTimerRef.current);
    }
    tuckTimerRef.current = setTimeout(() => {
      setToolbarTucked(false);
    }, 1100);
  }, [isTouchDevice]);

  const handlePageChange = useCallback(
    (pageNumber: number, scrollRatio: number) => {
      setCurrentPage(pageNumber);
      hoveredPageRef.current = {
        ...hoveredPageRef.current,
        pageNumber,
      };
      scheduleReadingStatePersist({ page: pageNumber, scrollRatio });
    },
    [scheduleReadingStatePersist, setCurrentPage],
  );

  const handleJumpToPage = useCallback(
    (pageNumber: number) => {
      setCurrentPage(pageNumber);
      viewportRef.current?.scrollToPage(pageNumber);
      scheduleReadingStatePersist({ page: pageNumber });
    },
    [scheduleReadingStatePersist, setCurrentPage],
  );

  const handleJumpToAnnotation = useCallback(
    (pageNumber: number, annotationId: string) => {
      setCurrentPage(pageNumber);
      setSelectedAnnotationId(annotationId);
      viewportRef.current?.scrollToPage(pageNumber);
    },
    [setCurrentPage, setSelectedAnnotationId],
  );

  const handleOpenNoteDrawerForAnnotation = useCallback(
    (annotationId: string) => {
      setSelectedAnnotationId(annotationId);
      toggleNotesDrawer(true);
    },
    [setSelectedAnnotationId, toggleNotesDrawer],
  );

  const handleZoomChange = useCallback(
    (nextZoom: number) => {
      const clamped = Math.min(3.5, Math.max(0.5, Number(nextZoom.toFixed(2))));
      setZoomLevel(clamped);
      scheduleReadingStatePersist({ zoom: clamped });
    },
    [scheduleReadingStatePersist, setZoomLevel],
  );

  const handleThemeChange = useCallback(
    (nextTheme: ThemeMode) => {
      setThemeMode(nextTheme);
      scheduleReadingStatePersist({ theme: nextTheme });
    },
    [scheduleReadingStatePersist, setThemeMode],
  );

  const handleColorShortcutOrPick = useCallback(
    (hex: string) => {
      setActiveHighlightColor(hex);
      const selectedId = useReaderStore.getState().selectedAnnotationId;
      if (selectedId) {
        updateAnnotation(selectedId, { color: hex });
      }
    },
    [setActiveHighlightColor, updateAnnotation],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableEventTarget(event.target)) return;

      const key = event.key.toLowerCase();

      // Undo / Redo (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y)
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) {
            redoAnnotation();
          } else {
            undoAnnotation();
          }
          return;
        }
        if (key === 'y') {
          event.preventDefault();
          redoAnnotation();
          return;
        }
        return;
      }
      if (event.altKey) return;

      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) {
          setSpacePanning(true);
        }
        return;
      }

      if (key === 'escape') {
        window.getSelection()?.removeAllRanges();
        setSelectedAnnotationId(null);
      } else if (key === 'delete' || key === 'backspace') {
        const selectedId = useReaderStore.getState().selectedAnnotationId;
        if (selectedId) {
          event.preventDefault();
          softDeleteAnnotation(selectedId);
          setSelectedAnnotationId(null);
        }
      } else if (key === 'v') {
        setActiveTool('select');
      } else if (key === 'm') {
        setActiveTool('pan');
      } else if (key === 'h') {
        setActiveTool('highlight');
        setActiveMarkupStyle('highlight');
      } else if (key === 'a') {
        setActiveTool('area');
      } else if (key === 'u') {
        setActiveTool('highlight');
        setActiveMarkupStyle('underline');
      } else if (key === 's') {
        setActiveTool('highlight');
        setActiveMarkupStyle('strikethrough');
      } else if (key === 'p') {
        setActiveTool('pen');
      } else if (key === 'e') {
        setActiveTool('eraser');
      } else if (key === 'i') {
        event.preventDefault();
        handleTriggerImagePicker();
      } else if (key === '[') {
        toggleLeftRail();
      } else if (key === ']') {
        toggleNotesDrawer();
      } else if (key === '=' || key === '+') {
        event.preventDefault();
        handleZoomChange(useReaderStore.getState().zoomLevel + 0.15);
      } else if (key === '-') {
        event.preventDefault();
        handleZoomChange(useReaderStore.getState().zoomLevel - 0.15);
      } else if (key === '0') {
        event.preventDefault();
        handleZoomChange(1.0);
      } else if (key >= '1' && key <= '6') {
        const swatch = HIGHLIGHT_SWATCHES[Number(key) - 1];
        if (swatch) {
          handleColorShortcutOrPick(swatch.hex);
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setSpacePanning(false);
      }
    };

    const onWindowBlur = () => {
      setSpacePanning(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    handleColorShortcutOrPick,
    handleTriggerImagePicker,
    handleZoomChange,
    redoAnnotation,
    setActiveMarkupStyle,
    setActiveTool,
    setSelectedAnnotationId,
    softDeleteAnnotation,
    toggleLeftRail,
    toggleNotesDrawer,
    undoAnnotation,
  ]);

  const theme = READER_THEMES[themeMode];

  return (
    <div
      data-reader-theme={themeMode}
      className={cn(
        'flex h-[100dvh] w-full flex-col overflow-hidden transition-colors duration-200',
        theme.shellBg,
      )}
    >
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />

      <ExportPdfModal
        open={exportModalOpen}
        onOpenChange={setExportModalOpen}
        documentId={docId}
        documentTitle={docRecord?.title ?? 'Lumina Study PDF'}
        localPdfBlobKey={docRecord?.localPdfBlobKey ?? null}
      />

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          const aspect =
            hoveredPageRef.current.aspectRatio ||
            defaultPageSize.width / Math.max(1, defaultPageSize.height);
          void handleInsertImageOnPage(currentPage, file, aspect);
        }}
      />

      <header
        className={cn(
          'z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b px-4 transition-colors',
          theme.topBar,
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 text-inherit hover:bg-zinc-500/15"
          >
            <Link href="/">
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Library</span>
            </Link>
          </Button>
          <span className="h-4 w-[1px] bg-current opacity-15" />
          <h1 className="truncate text-sm font-medium">
            {docRecord?.title ?? 'Opening document…'}
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title="Global Search (Cmd/Ctrl+K)"
            className="hidden h-7 items-center gap-1.5 rounded-lg border border-current/15 px-2 text-[11px] opacity-75 transition-opacity hover:opacity-100 md:inline-flex"
          >
            <Search className="h-3 w-3" />
            <span>Search</span>
            <kbd className="font-mono text-[10px] opacity-70">⌘K</kbd>
          </button>

          {status === 'ready' && (
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              title="Export Annotated PDF (non-destructive)"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-current/15 px-2.5 text-[11px] font-medium opacity-80 transition-opacity hover:opacity-100"
            >
              <Download className="h-3 w-3" />
              <span className="hidden sm:inline">Export PDF</span>
            </button>
          )}

          <Badge
            variant="outline"
            className={cn(
              'hidden gap-1.5 font-mono text-[10px] sm:inline-flex',
              theme.badgeClass,
            )}
          >
            {appMode === 'local-demo' ? (
              <>
                <Database className="h-3 w-3" />
                LOCAL DEMO
              </>
            ) : (
              <>
                <Cloud className="h-3 w-3 text-emerald-400" />
                SYNCED
              </>
            )}
          </Badge>
          <span className="font-mono text-xs opacity-65">
            {totalPages > 0 ? `${currentPage} / ${totalPages}` : ''}
          </span>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {status === 'ready' && pdfDoc && (
          <LeftNavigationRail
            open={leftRailOpen}
            pdfDoc={pdfDoc}
            outline={outline}
            currentPage={currentPage}
            themeMode={themeMode}
            onJumpToPage={handleJumpToPage}
            onClose={() => toggleLeftRail(false)}
          />
        )}

        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {status === 'loading' && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm opacity-75">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="font-mono text-xs">
                Streaming PDF viewport…
              </span>
            </div>
          )}

          {status === 'error' && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertCircle className="h-6 w-6 text-red-400" />
              <p className="max-w-md text-sm">
                {errorMessage ?? 'Could not load PDF.'}
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/">Return to Library</Link>
              </Button>
            </div>
          )}

          {status === 'ready' && pdfDoc && (
            <VirtualPdfViewport
              ref={viewportRef}
              documentId={docId}
              userId={effectiveUserId}
              pdfDoc={pdfDoc}
              defaultPageSize={defaultPageSize}
              zoomLevel={zoomLevel}
              themeMode={themeMode}
              activeTool={activeTool}
              activeMarkupStyle={activeMarkupStyle}
              activeHighlightColor={activeHighlightColor}
              activeInkColor={activeInkColor}
              activeInkWidth={activeInkWidth}
              selectedAnnotationId={selectedAnnotationId}
              initialPage={initialPage}
              isTouchDevice={isTouchDevice}
              spacePanning={spacePanning}
              onSelectAnnotation={setSelectedAnnotationId}
              onOpenNoteDrawer={handleOpenNoteDrawerForAnnotation}
              onChangeMarkupStyle={setActiveMarkupStyle}
              onDropImageFile={handleDropImageFile}
              onHoverPage={handleHoverPage}
              onPageChange={handlePageChange}
              onZoomChange={handleZoomChange}
              onUserScrollActivity={handleScrollActivity}
            />
          )}
        </main>

        {status === 'ready' && (
          <MarginNotesDrawer
            open={notesDrawerOpen}
            documentId={docId}
            userId={effectiveUserId}
            currentPage={currentPage}
            themeMode={themeMode}
            selectedAnnotationId={selectedAnnotationId}
            onJumpToAnnotation={handleJumpToAnnotation}
            onClose={() => toggleNotesDrawer(false)}
          />
        )}
      </div>

      {status === 'ready' && (
        <FloatingToolbar
          activeTool={activeTool}
          activeMarkupStyle={activeMarkupStyle}
          activeHighlightColor={activeHighlightColor}
          activeInkColor={activeInkColor}
          activeInkWidth={activeInkWidth}
          currentPage={currentPage}
          totalPages={totalPages}
          zoomLevel={zoomLevel}
          themeMode={themeMode}
          leftRailOpen={leftRailOpen}
          notesDrawerOpen={notesDrawerOpen}
          autoTucked={toolbarTucked}
          isTouchDevice={isTouchDevice}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={() => undoAnnotation()}
          onRedo={() => redoAnnotation()}
          onSelectTool={setActiveTool}
          onSelectMarkupStyle={setActiveMarkupStyle}
          onTriggerImagePicker={handleTriggerImagePicker}
          onSelectHighlightColor={handleColorShortcutOrPick}
          onSelectInkColor={setActiveInkColor}
          onSelectInkWidth={setActiveInkWidth}
          onJumpToPage={handleJumpToPage}
          onZoomChange={handleZoomChange}
          onThemeChange={handleThemeChange}
          onToggleLeftRail={() => toggleLeftRail()}
          onToggleNotesDrawer={() => toggleNotesDrawer()}
          onHoverChange={(hovering) => {
            toolbarHoveredRef.current = hovering;
            if (hovering) setToolbarTucked(false);
          }}
        />
      )}
    </div>
  );
}