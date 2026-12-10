import { describe, expect, it } from 'vitest';
import {
  coalesceSyncQueueItems,
  fromSupabaseAnnotationRow,
  resolveLastWriteWins,
  rewriteKeyToUserId,
  toSupabaseAnnotationRow,
} from '@/lib/db/syncEngine';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
  type AnnotationRecord,
  type SyncQueueItem,
} from '@/types/domain';

describe('Milestone 5 — Local-First Sync Queue Coalescing & LWW Conflict Resolution', () => {
  it('coalesces duplicate offline mutations per entity and orders blob uploads before metadata', () => {
    const queue: SyncQueueItem[] = [
      {
        id: 1,
        entityType: 'annotation',
        entityId: 'ann-1',
        documentId: LOCAL_DEMO_DOC_ID,
        operation: 'upsert',
        payload: { color: '#fde047' },
        retryCount: 0,
        createdAt: '2026-01-01T10:00:00.000Z',
      },
      {
        id: 2,
        entityType: 'reading_state',
        entityId: 'rs-1',
        documentId: LOCAL_DEMO_DOC_ID,
        operation: 'upsert',
        payload: { currentPage: 2 },
        retryCount: 0,
        createdAt: '2026-01-01T10:00:01.000Z',
      },
      {
        id: 3,
        entityType: 'annotation',
        entityId: 'ann-1',
        documentId: LOCAL_DEMO_DOC_ID,
        operation: 'delete',
        payload: { deletedAt: '2026-01-01T10:00:02.000Z' },
        retryCount: 0,
        createdAt: '2026-01-01T10:00:02.000Z',
      },
      {
        id: 4,
        entityType: 'blob',
        entityId: 'blob:pdf:doc-1',
        documentId: LOCAL_DEMO_DOC_ID,
        operation: 'upload_blob',
        payload: { localBlobKey: 'blob:pdf:doc-1' },
        retryCount: 0,
        createdAt: '2026-01-01T10:00:03.000Z',
      },
      {
        id: 5,
        entityType: 'reading_state',
        entityId: 'rs-1',
        documentId: LOCAL_DEMO_DOC_ID,
        operation: 'upsert',
        payload: { currentPage: 7 },
        retryCount: 0,
        createdAt: '2026-01-01T10:00:04.000Z',
      },
    ];

    const coalesced = coalesceSyncQueueItems(queue);
    expect(coalesced).toHaveLength(3);

    // 1. Blobs strictly flush before annotations & reading_state
    expect(coalesced[0].entityType).toBe('blob');
    // 2. Delete supersedes earlier upsert for ann-1
    expect(coalesced[1].entityId).toBe('ann-1');
    expect(coalesced[1].operation).toBe('delete');
    // 3. Latest reading_state supersedes earlier page update
    expect(coalesced[2].entityId).toBe('rs-1');
    expect(coalesced[2].payload.currentPage).toBe(7);
  });

  it('resolves cross-device deltas via deterministic Last-Write-Wins without losing tombstones', () => {
    const local: AnnotationRecord = {
      id: 'ann-lww-uuid',
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 3,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Sample quote',
      noteMarkdown: 'Older local edit',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.02 }],
      },
      deletedAt: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:05:00.000Z',
    };

    const staleRemote: AnnotationRecord = {
      ...local,
      color: HIGHLIGHT_SWATCHES[1].hex,
      updatedAt: '2026-01-01T10:04:00.000Z',
    };

    const newerRemoteDelete: AnnotationRecord = {
      ...local,
      deletedAt: '2026-01-01T10:06:00.000Z',
      updatedAt: '2026-01-01T10:06:00.000Z',
    };

    expect(resolveLastWriteWins(local, staleRemote).winner).toBe('local');
    const resolved = resolveLastWriteWins(local, newerRemoteDelete);
    expect(resolved.winner).toBe('remote');
    expect(resolved.record.deletedAt).toBe('2026-01-01T10:06:00.000Z');
  });

  it('round-trips AnnotationRecord <-> Supabase snake_case Postgres row accurately', () => {
    const original: AnnotationRecord = {
      id: crypto.randomUUID(),
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 2,
      type: 'highlight',
      color: '#38bdf8',
      quoteText: 'Zero-trust key boundary',
      noteMarkdown: '$x \\in [0, 1]$',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.12, y: 0.34, width: 0.56, height: 0.024 }],
      },
      deletedAt: null,
      createdAt: '2026-01-01T12:00:00.000Z',
      updatedAt: '2026-01-01T12:00:00.000Z',
    };

    const dbRow = toSupabaseAnnotationRow(original, LOCAL_DEMO_USER_ID);
    const parsed = fromSupabaseAnnotationRow(dbRow);

    expect(parsed).toEqual(original);
  });

  it('rewrites local-demo storage keys cleanly to authenticated user UUID on cloud migration', () => {
    const realUserId = '99999999-9999-4999-8999-999999999999';
    const localKey = `${LOCAL_DEMO_USER_ID}/${LOCAL_DEMO_DOC_ID}/source.pdf`;

    expect(rewriteKeyToUserId(localKey, realUserId)).toBe(
      `${realUserId}/${LOCAL_DEMO_DOC_ID}/source.pdf`,
    );
    // Already-scoped keys stay untouched
    expect(
      rewriteKeyToUserId(
        `${realUserId}/${LOCAL_DEMO_DOC_ID}/thumb.webp`,
        realUserId,
      ),
    ).toBe(`${realUserId}/${LOCAL_DEMO_DOC_ID}/thumb.webp`);
    expect(rewriteKeyToUserId(null, realUserId)).toBeNull();
  });
});