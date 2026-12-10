import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
} from 'pdfjs-dist/types/src/display/api';

export type PdfJsLib = typeof import('pdfjs-dist');

export type PdfSource =
  | { type: 'url'; url: string }
  | { type: 'blobUrl'; url: string }
  | { type: 'bytes'; data: Uint8Array };

export interface PageNativeSize {
  width: number;
  height: number;
}

export interface ComputedPageMetrics {
  cssWidth: number;
  cssHeight: number;
  scale: number;
}

export interface OutlineNode {
  id: string;
  title: string;
  pageNumber: number | null;
  children: OutlineNode[];
}

export const PDF_VIRTUAL_OVERSCAN = 2;
export const PDF_PAGE_GAP_PX = 20;
export const MAX_RENDER_DPR = 3.5;
export const MOBILE_MIN_CANVAS_WIDTH_PX = 1200;
export const MOBILE_MAX_CANVAS_PIXELS = 5_000_000;
export const DESKTOP_MAX_CANVAS_PIXELS = 10_000_000;

let cachedPdfJs: PdfJsLib | null = null;

/**
 * Lazily loads pdfjs-dist exclusively on the client and configures the local
 * self-hosted worker copied into public/pdf.worker.min.mjs.
 */
export async function getPdfJs(): Promise<PdfJsLib> {
  if (typeof window === 'undefined') {
    throw new Error('getPdfJs() may only be invoked in the browser.');
  }
  if (cachedPdfJs) {
    return cachedPdfJs;
  }

  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  cachedPdfJs = pdfjs;
  return pdfjs;
}

/**
 * Loads an immutable PDF document using HTTP Range Requests for remote R2 URLs
 * (`disableAutoFetch: true`), zero-copy local IndexedDB blob URLs, or cloned Uint8Array bytes.
 */
export async function createPdfLoadingTask(
  source: PdfSource,
): Promise<PDFDocumentLoadingTask> {
  const pdfjs = await getPdfJs();

  if (source.type === 'url') {
    return pdfjs.getDocument({
      url: source.url,
      disableAutoFetch: true,
      disableStream: false,
      rangeChunkSize: 65536,
      withCredentials: false,
    });
  }

  if (source.type === 'blobUrl') {
    // Zero-copy local IndexedDB Blob streaming (avoids 3x ArrayBuffer RAM spikes!)
    return pdfjs.getDocument({
      url: source.url,
      disableAutoFetch: false,
      disableStream: false,
    });
  }

  const cloned = new Uint8Array(source.data);
  return pdfjs.getDocument({
    data: cloned,
  });
}

/**
 * Pure geometry calculator projecting native PDF points into crisp CSS pixels
 * responsive to viewport width and zoom factor [0.5, 3.0].
 */
export function computePageMetrics(params: {
  nativeWidth: number;
  nativeHeight: number;
  viewportWidth: number;
  zoomLevel: number;
  horizontalPadding?: number;
  maxBaseWidth?: number;
}): ComputedPageMetrics {
  const {
    nativeWidth,
    nativeHeight,
    viewportWidth,
    zoomLevel,
    horizontalPadding = viewportWidth < 640 ? 16 : 48,
    maxBaseWidth = 880,
  } = params;

  const safeNativeW = Math.max(1, nativeWidth);
  const safeNativeH = Math.max(1, nativeHeight);
  const safeZoom = Math.min(3.5, Math.max(0.5, zoomLevel));

  const availableWidth = Math.max(260, viewportWidth - horizontalPadding);
  const baseWidth = Math.min(availableWidth, maxBaseWidth);
  const rawScale = (baseWidth / safeNativeW) * safeZoom;

  // Snap scale directly to exact cssWidth so PDF.js TextLayer & canvas align to 0.0px drift
  const cssWidth = Math.round(safeNativeW * rawScale);
  const scale = cssWidth / safeNativeW;
  const cssHeight = Math.round(safeNativeH * scale);

  return {
    cssWidth,
    cssHeight,
    scale,
  };
}

/**
 * Pure helper verifying strict virtualization bounds (`visiblePages ± overscan`).
 */
export function computeVirtualWindowRange(params: {
  totalPages: number;
  firstVisibleIndex: number;
  lastVisibleIndex: number;
  overscan?: number;
}): { startIndex: number; endIndex: number; mountedCount: number } {
  const {
    totalPages,
    firstVisibleIndex,
    lastVisibleIndex,
    overscan = PDF_VIRTUAL_OVERSCAN,
  } = params;

  if (totalPages <= 0) {
    return { startIndex: 0, endIndex: -1, mountedCount: 0 };
  }

  const clampedFirst = Math.max(0, Math.min(totalPages - 1, firstVisibleIndex));
  const clampedLast = Math.max(
    clampedFirst,
    Math.min(totalPages - 1, lastVisibleIndex),
  );
  const startIndex = Math.max(0, clampedFirst - overscan);
  const endIndex = Math.min(totalPages - 1, clampedLast + overscan);

  return {
    startIndex,
    endIndex,
    mountedCount: endIndex - startIndex + 1,
  };
}

interface RawPdfOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items: RawPdfOutlineItem[];
}

async function resolveDestToPageNumber(
  pdfDoc: PDFDocumentProxy,
  dest: string | unknown[] | null,
): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved =
      typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;

    const ref = resolved[0];
    if (typeof ref === 'number') {
      return ref + 1;
    }
    if (ref && typeof ref === 'object') {
      const pageIndex = await pdfDoc.getPageIndex(
        ref as Parameters<PDFDocumentProxy['getPageIndex']>[0],
      );
      return pageIndex + 1;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts nested PDF bookmarks (Outline / TOC) with resolved 1-indexed pages.
 */
export async function resolvePdfOutline(
  pdfDoc: PDFDocumentProxy,
): Promise<OutlineNode[]> {
  const rawOutline = (await pdfDoc.getOutline()) as RawPdfOutlineItem[] | null;
  if (!rawOutline || rawOutline.length === 0) {
    return [];
  }

  let seq = 0;

  async function walk(items: RawPdfOutlineItem[]): Promise<OutlineNode[]> {
    const nodes: OutlineNode[] = [];
    for (const item of items) {
      seq += 1;
      const pageNumber = await resolveDestToPageNumber(pdfDoc, item.dest);
      const children =
        item.items && item.items.length > 0 ? await walk(item.items) : [];
      nodes.push({
        id: `outline-${seq}`,
        title: item.title.trim() || 'Untitled Section',
        pageNumber,
        children,
      });
    }
    return nodes;
  }

  return walk(rawOutline);
}