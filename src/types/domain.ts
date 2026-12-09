export type ThemeMode = 'dark' | 'light' | 'sepia';

export type ReaderTool = 'select' | 'highlight' | 'pen' | 'eraser' | 'image';

export type AnnotationType = 'highlight' | 'image' | 'ink' | 'note';

export interface HighlightSwatch {
  id: string;
  name: string;
  hex: string;
  shortcut: '1' | '2' | '3' | '4' | '5' | '6';
}

export const HIGHLIGHT_SWATCHES: readonly HighlightSwatch[] = [
  { id: 'yellow', name: 'Yellow', hex: '#fde047', shortcut: '1' },
  { id: 'green', name: 'Green', hex: '#4ade80', shortcut: '2' },
  { id: 'sky', name: 'Sky', hex: '#38bdf8', shortcut: '3' },
  { id: 'pink', name: 'Pink', hex: '#f472b6', shortcut: '4' },
  { id: 'purple', name: 'Purple', hex: '#c084fc', shortcut: '5' },
  { id: 'orange', name: 'Orange', hex: '#fb923c', shortcut: '6' },
] as const;

export const LOCAL_DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_DEMO_DOC_ID = '11111111-1111-4111-8111-111111111111';

/**
 * Normalized rectangle relative to native PDF page dimensions [0.0, 1.0].
 * Origin (0, 0) is top-left of the page.
 */
export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

/** Normalized freehand point tuple: [x (0..1), y (0..1), pressure (0..1)] */
export type InkPoint = [number, number, number];

export interface HighlightPayload {
  kind: 'highlight';
  rects: NormalizedRect[];
}

export interface ImagePayload {
  kind: 'image';
  rect: NormalizedRect;
  aspectRatio: number;
  r2Key: string | null;
  localBlobKey: string;
  alt?: string;
}

export interface InkPayload {
  kind: 'ink';
  points: InkPoint[];
  strokeWidth: number; // Normalized relative to page width (e.g. 0.004)
  opacity: number;
}

export interface NotePayload {
  kind: 'note';
  anchor: NormalizedPoint;
}

export type AnnotationPayload =
  | HighlightPayload
  | ImagePayload
  | InkPayload
  | NotePayload;

export interface AnnotationRecord {
  id: string; // Immutable crypto.randomUUID()
  documentId: string;
  userId: string;
  pageNumber: number; // 1-indexed
  type: AnnotationType;
  color: string; // Hex color (e.g. '#fde047')
  quoteText: string | null;
  noteMarkdown: string | null;
  payload: AnnotationPayload;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  r2Key: string;
  thumbnailR2Key: string | null;
  localPdfBlobKey: string | null;
  localThumbnailBlobKey: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ReadingStateRecord {
  id: string;
  documentId: string;
  userId: string;
  currentPage: number;
  scrollRatio: number; // [0.0, 1.0]
  zoomLevel: number; // e.g. 1.0
  themeMode: ThemeMode;
  updatedAt: string;
}

export type SyncEntityType = 'document' | 'annotation' | 'reading_state' | 'blob';
export type SyncOperation = 'upsert' | 'delete' | 'upload_blob';

export interface SyncQueueItem {
  id?: number;
  entityType: SyncEntityType;
  entityId: string;
  documentId: string;
  operation: SyncOperation;
  payload: Record<string, unknown>;
  retryCount: number;
  createdAt: string;
}

export interface LocalBlobRecord {
  key: string;
  documentId: string;
  kind: 'pdf' | 'thumbnail' | 'image';
  mimeType: string;
  blob: Blob;
  uploadedToR2: boolean;
  r2Key: string | null;
  createdAt: string;
}
