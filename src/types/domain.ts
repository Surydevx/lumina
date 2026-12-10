export type ThemeMode = 'dark' | 'light' | 'sepia';

export type ReaderTool = 'select' | 'pan' | 'highlight' | 'area' | 'pen' | 'eraser' | 'image';

export type TextMarkupStyle = 'highlight' | 'underline' | 'strikethrough';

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

export const MODERN_PALETTE_SWATCHES: readonly string[] = [
  '#fde047', // Sun Yellow
  '#4ade80', // Emerald
  '#38bdf8', // Sky
  '#f472b6', // Rose Pink
  '#c084fc', // Lavender
  '#fb923c', // Tangerine
  '#f87171', // Coral Red
  '#2dd4bf', // Teal
  '#818cf8', // Indigo
  '#a3e635', // Lime
  '#facc15', // Amber
  '#e4e4e7', // Silver
] as const;

export const LOCAL_DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_DEMO_DOC_ID = '11111111-1111-4111-8111-111111111111';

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

export type InkPoint = [number, number, number];

export interface HighlightPayload {
  kind: 'highlight';
  /** Defaults to 'highlight' for backwards compatibility */
  style?: TextMarkupStyle;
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
  strokeWidth: number;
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
  id: string;
  documentId: string;
  userId: string;
  pageNumber: number;
  type: AnnotationType;
  color: string;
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
  scrollRatio: number;
  zoomLevel: number;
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