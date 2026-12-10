import type { TextContent } from 'pdfjs-dist/types/src/display/api';

interface CachedPageEntry {
  key: string;
  documentId: string;
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  bytes: number;
}

const MOBILE_MAX_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB strict mobile budget
const DESKTOP_MAX_CACHE_BYTES = 120 * 1024 * 1024; // 120 MB desktop budget
const MAX_TEXT_ENTRIES = 24;

const canvasCache = new Map<string, CachedPageEntry>();
const textCache = new Map<string, TextContent>();
let currentCacheBytes = 0;

function getCacheByteLimit(): number {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: coarse)').matches
  ) {
    return MOBILE_MAX_CACHE_BYTES;
  }
  return DESKTOP_MAX_CACHE_BYTES;
}

export function buildPageCacheKey(
  documentId: string,
  pageNumber: number,
  cssWidth: number,
  dprBucket: number,
): string {
  return `${documentId}:p${pageNumber}:w${cssWidth}:d${dprBucket}`;
}

export function getCachedPageCanvas(key: string): CachedPageEntry | undefined {
  const hit = canvasCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  canvasCache.delete(key);
  canvasCache.set(key, hit);
  return hit;
}

/**
 * Takes ownership of an already-rendered offscreen canvas (zero second copy!)
 * and enforces a strict byte-budget LRU eviction policy.
 */
export function takeCachedPageCanvas(
  documentId: string,
  key: string,
  renderedOffscreen: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
): void {
  if (renderedOffscreen.width === 0 || renderedOffscreen.height === 0) return;

  const existing = canvasCache.get(key);
  if (existing) {
    currentCacheBytes = Math.max(0, currentCacheBytes - existing.bytes);
    existing.canvas.width = 0;
    existing.canvas.height = 0;
    canvasCache.delete(key);
  }

  const bytes = renderedOffscreen.width * renderedOffscreen.height * 4;
  const maxBytes = getCacheByteLimit();

  // If a single extreme canvas exceeds the entire budget, don't hoard it
  if (bytes > maxBytes * 0.75) {
    renderedOffscreen.width = 0;
    renderedOffscreen.height = 0;
    return;
  }

  canvasCache.set(key, {
    key,
    documentId,
    canvas: renderedOffscreen,
    cssWidth,
    cssHeight,
    bytes,
  });
  currentCacheBytes += bytes;

  while (currentCacheBytes > maxBytes && canvasCache.size > 1) {
    const oldestKey = canvasCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = canvasCache.get(oldestKey);
    if (evicted) {
      currentCacheBytes = Math.max(0, currentCacheBytes - evicted.bytes);
      evicted.canvas.width = 0;
      evicted.canvas.height = 0;
    }
    canvasCache.delete(oldestKey);
  }
}

export function getCachedTextContent(
  documentId: string,
  pageNumber: number,
): TextContent | undefined {
  const key = `${documentId}:t${pageNumber}`;
  const hit = textCache.get(key);
  if (!hit) return undefined;
  textCache.delete(key);
  textCache.set(key, hit);
  return hit;
}

export function setCachedTextContent(
  documentId: string,
  pageNumber: number,
  content: TextContent,
): void {
  const key = `${documentId}:t${pageNumber}`;
  textCache.delete(key);
  textCache.set(key, content);

  while (textCache.size > MAX_TEXT_ENTRIES) {
    const oldest = textCache.keys().next().value;
    if (!oldest) break;
    textCache.delete(oldest);
  }
}

export function clearDocumentRenderCache(documentId: string): void {
  for (const [key, entry] of canvasCache.entries()) {
    if (entry.documentId === documentId) {
      currentCacheBytes = Math.max(0, currentCacheBytes - entry.bytes);
      entry.canvas.width = 0;
      entry.canvas.height = 0;
      canvasCache.delete(key);
    }
  }
  const prefix = `${documentId}:`;
  for (const key of textCache.keys()) {
    if (key.startsWith(prefix)) {
      textCache.delete(key);
    }
  }
}