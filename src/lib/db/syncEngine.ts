import type { RealtimeChannel } from '@supabase/supabase-js';
import { getLuminaDb } from '@/lib/db/dexie';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { getAppMode } from '@/lib/supabase/config';
import {
  LOCAL_DEMO_USER_ID,
  type AnnotationPayload,
  type AnnotationRecord,
  type AnnotationType,
  type DocumentRecord,
  type ReadingStateRecord,
  type SyncQueueItem,
  type ThemeMode,
} from '@/types/domain';

// ============================================================================
// Pure Sync Primitives (Coalescing, LWW Conflict Resolution, Row Mapping)
// ============================================================================

/**
 * Coalesces redundant queued mutations for the same `(entityType, entityId)`
 * prior to flushing so rapid edits incur minimal Supabase & R2 writes.
 */
export function coalesceSyncQueueItems(
  items: readonly SyncQueueItem[],
): SyncQueueItem[] {
  const ordered = [...items].sort((a, b) => {
    const timeCmp = a.createdAt.localeCompare(b.createdAt);
    if (timeCmp !== 0) return timeCmp;
    return (a.id ?? 0) - (b.id ?? 0);
  });

  const latestByKey = new Map<string, SyncQueueItem>();
  for (const item of ordered) {
    const key = `${item.entityType}:${item.entityId}`;
    latestByKey.set(key, item);
  }

  // Ensure blobs upload before documents/annotations referencing them
  const priority: Record<SyncQueueItem['entityType'], number> = {
    blob: 0,
    document: 1,
    annotation: 2,
    reading_state: 3,
  };

  return Array.from(latestByKey.values()).sort(
    (a, b) => priority[a.entityType] - priority[b.entityType],
  );
}

/**
 * Deterministic Last-Write-Wins conflict resolver comparing UTC ISO timestamps.
 * Never merges distinct annotation UUIDs.
 */
export function resolveLastWriteWins<T extends { updatedAt: string }>(
  local: T | undefined,
  remote: T,
): { winner: 'local' | 'remote'; record: T } {
  if (!local) {
    return { winner: 'remote', record: remote };
  }
  if (remote.updatedAt > local.updatedAt) {
    return { winner: 'remote', record: remote };
  }
  return { winner: 'local', record: local };
}

/**
 * Migrates storage keys created locally before sign-in (`00000000-.../...`)
 * to the authenticated user's real UUID prefix so Postgres rows & cloud objects
 * always stay 100% in sync.
 */
export function rewriteKeyToUserId(
  key: string | null,
  userId: string,
): string | null {
  if (!key) return null;
  const demoPrefix = `${LOCAL_DEMO_USER_ID}/`;
  if (key.startsWith(demoPrefix)) {
    return `${userId}/${key.slice(demoPrefix.length)}`;
  }
  return key;
}

export function toSupabaseDocumentRow(
  doc: DocumentRecord,
  userId: string,
): Record<string, unknown> {
  return {
    id: doc.id,
    user_id: userId,
    title: doc.title,
    file_name: doc.fileName,
    file_size: doc.fileSize,
    page_count: doc.pageCount,
    r2_key: rewriteKeyToUserId(doc.r2Key, userId) ?? doc.r2Key,
    thumbnail_r2_key: rewriteKeyToUserId(doc.thumbnailR2Key, userId),
    tags: doc.tags,
    created_at: doc.createdAt,
    updated_at: doc.updatedAt,
  };
}

export function fromSupabaseDocumentRow(
  row: Record<string, unknown>,
  existingLocal?: DocumentRecord,
): DocumentRecord | null {
  if (typeof row.id !== 'string' || typeof row.user_id !== 'string') {
    return null;
  }

  return {
    id: row.id,
    userId: row.user_id,
    title: typeof row.title === 'string' ? row.title : 'Untitled PDF',
    fileName: typeof row.file_name === 'string' ? row.file_name : 'document.pdf',
    fileSize: typeof row.file_size === 'number' ? row.file_size : 0,
    pageCount: typeof row.page_count === 'number' ? row.page_count : 0,
    r2Key: typeof row.r2_key === 'string' ? row.r2_key : '',
    thumbnailR2Key:
      typeof row.thumbnail_r2_key === 'string' ? row.thumbnail_r2_key : null,
    localPdfBlobKey: existingLocal?.localPdfBlobKey ?? null,
    localThumbnailBlobKey:
      existingLocal?.localThumbnailBlobKey ??
      (typeof row.thumbnail_r2_key === 'string' ? `blob:thumb:${row.id}` : null),
    tags: Array.isArray(row.tags)
      ? row.tags.filter((t): t is string => typeof t === 'string')
      : [],
    createdAt:
      typeof row.created_at === 'string'
        ? row.created_at
        : new Date().toISOString(),
    updatedAt:
      typeof row.updated_at === 'string'
        ? row.updated_at
        : new Date().toISOString(),
  };
}

export function toSupabaseAnnotationRow(
  ann: AnnotationRecord,
  userId: string,
): Record<string, unknown> {
  const normalizedPayload =
    ann.payload.kind === 'image'
      ? {
          ...ann.payload,
          r2Key: rewriteKeyToUserId(ann.payload.r2Key, userId),
        }
      : ann.payload;

  return {
    id: ann.id,
    document_id: ann.documentId,
    user_id: userId,
    page_number: ann.pageNumber,
    type: ann.type,
    color: ann.color,
    quote_text: ann.quoteText,
    note_markdown: ann.noteMarkdown,
    payload: normalizedPayload,
    deleted_at: ann.deletedAt,
    created_at: ann.createdAt,
    updated_at: ann.updatedAt,
  };
}

export function fromSupabaseAnnotationRow(
  row: Record<string, unknown>,
): AnnotationRecord | null {
  if (
    typeof row.id !== 'string' ||
    typeof row.document_id !== 'string' ||
    typeof row.user_id !== 'string' ||
    typeof row.page_number !== 'number' ||
    typeof row.type !== 'string' ||
    !row.payload ||
    typeof row.payload !== 'object'
  ) {
    return null;
  }

  return {
    id: row.id,
    documentId: row.document_id,
    userId: row.user_id,
    pageNumber: row.page_number,
    type: row.type as AnnotationType,
    color: typeof row.color === 'string' ? row.color : '#fde047',
    quoteText: typeof row.quote_text === 'string' ? row.quote_text : null,
    noteMarkdown:
      typeof row.note_markdown === 'string' ? row.note_markdown : null,
    payload: row.payload as AnnotationPayload,
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
    createdAt:
      typeof row.created_at === 'string'
        ? row.created_at
        : new Date().toISOString(),
    updatedAt:
      typeof row.updated_at === 'string'
        ? row.updated_at
        : new Date().toISOString(),
  };
}

export function toSupabaseReadingStateRow(
  state: ReadingStateRecord,
  userId: string,
): Record<string, unknown> {
  return {
    id: state.id,
    document_id: state.documentId,
    user_id: userId,
    current_page: state.currentPage,
    scroll_ratio: state.scrollRatio,
    zoom_level: state.zoomLevel,
    theme_mode: state.themeMode,
    updated_at: state.updatedAt,
  };
}

export function fromSupabaseReadingStateRow(
  row: Record<string, unknown>,
): ReadingStateRecord | null {
  if (
    typeof row.id !== 'string' ||
    typeof row.document_id !== 'string' ||
    typeof row.user_id !== 'string'
  ) {
    return null;
  }

  const mode =
    row.theme_mode === 'light' || row.theme_mode === 'sepia'
      ? row.theme_mode
      : 'dark';

  return {
    id: row.id,
    documentId: row.document_id,
    userId: row.user_id,
    currentPage: typeof row.current_page === 'number' ? row.current_page : 1,
    scrollRatio: typeof row.scroll_ratio === 'number' ? row.scroll_ratio : 0,
    zoomLevel: typeof row.zoom_level === 'number' ? row.zoom_level : 1.0,
    themeMode: mode as ThemeMode,
    updatedAt:
      typeof row.updated_at === 'string'
        ? row.updated_at
        : new Date().toISOString(),
  };
}

// ============================================================================
// Debounced Background Outbox Flusher & Realtime Delta Subscriber
// ============================================================================

let flushTimer: ReturnType<typeof setTimeout> | null = null;
let isFlushing = false;
let onlineListenerBound = false;

function bindOnlineFlushListener(): void {
  if (typeof window === 'undefined' || onlineListenerBound) return;
  onlineListenerBound = true;
  window.addEventListener('online', () => {
    scheduleSyncFlush(100);
  });
}

export function scheduleSyncFlush(delayMs = 400): void {
  if (typeof window === 'undefined') return;
  if (getAppMode() !== 'cloud') return;

  bindOnlineFlushListener();

  if (flushTimer) {
    clearTimeout(flushTimer);
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushSyncQueueNow();
  }, delayMs);
}

async function uploadQueuedBlobToR2(item: SyncQueueItem): Promise<boolean> {
  const db = getLuminaDb();
  const blobKey =
    typeof item.payload.localBlobKey === 'string'
      ? item.payload.localBlobKey
      : item.entityId;
  const blobRec = await db.localBlobs.get(blobKey);
  if (!blobRec || blobRec.uploadedToR2) {
    return true;
  }

  const assetId =
    typeof item.payload.assetId === 'string' ? item.payload.assetId : undefined;

  const presignRes = await fetch('/api/storage/presign-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      documentId: blobRec.documentId,
      kind: blobRec.kind,
      contentType: blobRec.mimeType,
      contentLength: blobRec.blob.size,
      assetId,
    }),
  });

  if (!presignRes.ok) {
    return false;
  }

  const data = (await presignRes.json()) as {
    url?: string;
    key?: string;
  };
  if (!data.url || !data.key) return false;

  const putRes = await fetch(data.url, {
    method: 'PUT',
    headers: { 'Content-Type': blobRec.mimeType },
    body: blobRec.blob,
  });

  if (!putRes.ok) {
    return false;
  }

  await db.localBlobs.update(blobKey, {
    uploadedToR2: true,
    r2Key: data.key,
  });

  if (blobRec.kind === 'pdf') {
    await db.documents.update(blobRec.documentId, { r2Key: data.key });
  } else if (blobRec.kind === 'thumbnail') {
    await db.documents.update(blobRec.documentId, { thumbnailR2Key: data.key });
  } else if (blobRec.kind === 'image') {
    const docAnns = await db.annotations
      .where('documentId')
      .equals(blobRec.documentId)
      .toArray();
    for (const ann of docAnns) {
      if (
        ann.payload.kind === 'image' &&
        ann.payload.localBlobKey === blobKey &&
        ann.payload.r2Key !== data.key
      ) {
        await db.annotations.update(ann.id, {
          payload: { ...ann.payload, r2Key: data.key },
        });
      }
    }
  }

  return true;
}

export async function flushSyncQueueNow(): Promise<{
  processed: number;
  remaining: number;
}> {
  if (getAppMode() !== 'cloud') {
    return { processed: 0, remaining: 0 };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { processed: 0, remaining: 0 };
  }
  if (isFlushing) {
    return { processed: 0, remaining: 0 };
  }

  const supabase = createSupabaseBrowserClient();
  if (!supabase) return { processed: 0, remaining: 0 };

  isFlushing = true;
  let processed = 0;

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { processed: 0, remaining: 0 };
    }

    const db = getLuminaDb();
    const rawItems = await db.syncQueue.toArray();
    if (rawItems.length === 0) {
      return { processed: 0, remaining: 0 };
    }

    const coalesced = coalesceSyncQueueItems(rawItems);

    for (const item of coalesced) {
      let ok = false;

      try {
        if (item.entityType === 'blob' && item.operation === 'upload_blob') {
          ok = await uploadQueuedBlobToR2(item);
        } else if (item.entityType === 'document') {
          if (item.operation === 'delete') {
            const delRes = await fetch(`/api/documents/${item.entityId}`, {
              method: 'DELETE',
            });
            ok = delRes.ok || delRes.status === 404;
          } else {
            const doc = await db.documents.get(item.entityId);
            if (!doc) {
              ok = true;
            } else {
              const { error } = await supabase
                .from('documents')
                .upsert(toSupabaseDocumentRow(doc, user.id));
              ok = !error;
            }
          }
        } else if (item.entityType === 'annotation') {
          const ann = await db.annotations.get(item.entityId);
          if (!ann) {
            ok = true;
          } else {
            const { error } = await supabase
              .from('annotations')
              .upsert(toSupabaseAnnotationRow(ann, user.id));
            ok = !error;
          }
        } else if (item.entityType === 'reading_state') {
          const rs = await db.readingStates
            .where('documentId')
            .equals(item.documentId)
            .first();
          if (!rs) {
            ok = true;
          } else {
            const { error } = await supabase
              .from('reading_state')
              .upsert(toSupabaseReadingStateRow(rs, user.id), {
                onConflict: 'user_id,document_id',
              });
            ok = !error;
          }
        }
      } catch {
        ok = false;
      }

      const matchingRawIds = rawItems
        .filter(
          (r) =>
            r.entityType === item.entityType &&
            r.entityId === item.entityId &&
            typeof r.id === 'number',
        )
        .map((r) => r.id as number);

      if (ok) {
        await db.syncQueue.bulkDelete(matchingRawIds);
        processed += 1;
      } else if (typeof item.id === 'number') {
        await db.syncQueue.update(item.id, { retryCount: item.retryCount + 1 });
      }
    }

    const remaining = await db.syncQueue.count();
    if (remaining > 0) {
      const backoffMs = Math.min(30_000, 1500 * Math.max(1, remaining));
      scheduleSyncFlush(backoffMs);
    }

    return { processed, remaining };
  } finally {
    isFlushing = false;
  }
}

/**
 * Pulls remote documents and reading states from Supabase and merges them into
 * local IndexedDB via Last-Write-Wins without blocking local rendering.
 */
export async function pullLibraryFromCloud(): Promise<boolean> {
  if (getAppMode() !== 'cloud') return false;
  const supabase = createSupabaseBrowserClient();
  if (!supabase) return false;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const [docsRes, statesRes] = await Promise.all([
    supabase
      .from('documents')
      .select('*')
      .order('updated_at', { ascending: false }),
    supabase.from('reading_state').select('*'),
  ]);

  const db = getLuminaDb();

  if (docsRes.data && docsRes.data.length > 0) {
    for (const row of docsRes.data as Record<string, unknown>[]) {
      const id = typeof row.id === 'string' ? row.id : null;
      if (!id) continue;
      const local = await db.documents.get(id);
      const parsed = fromSupabaseDocumentRow(row, local);
      if (!parsed) continue;
      const { winner, record } = resolveLastWriteWins(local, parsed);
      if (winner === 'remote') {
        await db.documents.put(record);
      }
    }
  }

  if (statesRes.data && statesRes.data.length > 0) {
    for (const row of statesRes.data as Record<string, unknown>[]) {
      const parsed = fromSupabaseReadingStateRow(row);
      if (!parsed) continue;
      const local = await db.readingStates
        .where('documentId')
        .equals(parsed.documentId)
        .first();
      const { winner, record } = resolveLastWriteWins(local, parsed);
      if (winner === 'remote') {
        await db.readingStates.put(record);
      }
    }
  }

  return true;
}

/**
 * Pulls remote annotations & reading_state for a specific document and
 * subscribes to live Supabase Realtime deltas across devices.
 */
export async function syncDocumentAndSubscribeRealtime(params: {
  documentId: string;
  onRemoteAnnotation: (record: AnnotationRecord) => void;
  onRemoteReadingState: (state: ReadingStateRecord) => void;
}): Promise<() => void> {
  if (getAppMode() !== 'cloud') {
    return () => {};
  }

  const supabase = createSupabaseBrowserClient();
  if (!supabase) {
    return () => {};
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return () => {};
  }

  const db = getLuminaDb();

  // 1. Initial pull of document annotations + reading_state
  const [annRes, stateRes] = await Promise.all([
    supabase
      .from('annotations')
      .select('*')
      .eq('document_id', params.documentId),
    supabase
      .from('reading_state')
      .select('*')
      .eq('document_id', params.documentId)
      .maybeSingle(),
  ]);

  if (annRes.data) {
    for (const row of annRes.data as Record<string, unknown>[]) {
      const remote = fromSupabaseAnnotationRow(row);
      if (!remote) continue;
      const local = await db.annotations.get(remote.id);
      const { winner, record } = resolveLastWriteWins(local, remote);
      if (winner === 'remote') {
        await db.annotations.put(record);
        params.onRemoteAnnotation(record);
      }
    }
  }

  if (stateRes.data) {
    const remoteState = fromSupabaseReadingStateRow(
      stateRes.data as Record<string, unknown>,
    );
    if (remoteState) {
      const localState = await db.readingStates
        .where('documentId')
        .equals(params.documentId)
        .first();
      const { winner, record } = resolveLastWriteWins(localState, remoteState);
      if (winner === 'remote') {
        await db.readingStates.put(record);
        params.onRemoteReadingState(record);
      }
    }
  }

  // 2. Live Realtime deltas channel scoped strictly to active documentId
  const channel: RealtimeChannel = supabase
    .channel(`lumina-doc-${params.documentId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'annotations',
        filter: `document_id=eq.${params.documentId}`,
      },
      (payload) => {
        const raw = payload.new as Record<string, unknown> | undefined;
        if (!raw) return;
        const remote = fromSupabaseAnnotationRow(raw);
        if (!remote) return;

        void (async () => {
          const local = await db.annotations.get(remote.id);
          const { winner, record } = resolveLastWriteWins(local, remote);
          if (winner === 'remote') {
            await db.annotations.put(record);
            params.onRemoteAnnotation(record);
          }
        })();
      },
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'reading_state',
        filter: `document_id=eq.${params.documentId}`,
      },
      (payload) => {
        const raw = payload.new as Record<string, unknown> | undefined;
        if (!raw) return;
        const remoteState = fromSupabaseReadingStateRow(raw);
        if (!remoteState) return;

        void (async () => {
          const localState = await db.readingStates
            .where('documentId')
            .equals(params.documentId)
            .first();
          const { winner, record } = resolveLastWriteWins(
            localState,
            remoteState,
          );
          if (winner === 'remote') {
            await db.readingStates.put(record);
            params.onRemoteReadingState(record);
          }
        })();
      },
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}