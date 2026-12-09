import { create } from 'zustand';
import { getLuminaDb } from '@/lib/db/dexie';
import { scheduleSyncFlush } from '@/lib/db/syncEngine';
import type {
  AnnotationPayload,
  AnnotationRecord,
  AnnotationType,
} from '@/types/domain';

export interface CreateAnnotationInput {
  documentId: string;
  userId: string;
  pageNumber: number;
  type: AnnotationType;
  color: string;
  quoteText?: string | null;
  noteMarkdown?: string | null;
  payload: AnnotationPayload;
}

interface AnnotationsState {
  byId: Record<string, AnnotationRecord>;
  byPage: Record<number, string[]>;
  hydratedDocumentId: string | null;

  hydrateDocument: (documentId: string) => Promise<void>;
  createAnnotation: (input: CreateAnnotationInput) => AnnotationRecord;
  updateAnnotation: (
    id: string,
    patch: Partial<
      Pick<AnnotationRecord, 'color' | 'noteMarkdown' | 'quoteText' | 'payload'>
    >,
  ) => void;
  softDeleteAnnotation: (id: string) => void;
  applyRemoteDelta: (record: AnnotationRecord) => void;
  clear: () => void;
}

function buildPageIndex(records: AnnotationRecord[]): {
  byId: Record<string, AnnotationRecord>;
  byPage: Record<number, string[]>;
} {
  const byId: Record<string, AnnotationRecord> = {};
  const byPage: Record<number, string[]> = {};

  const sorted = [...records]
    .filter((r) => r.deletedAt === null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const rec of sorted) {
    byId[rec.id] = rec;
    const list = byPage[rec.pageNumber];
    if (list) {
      list.push(rec.id);
    } else {
      byPage[rec.pageNumber] = [rec.id];
    }
  }

  return { byId, byPage };
}

export const useAnnotationsStore = create<AnnotationsState>((set, get) => ({
  byId: {},
  byPage: {},
  hydratedDocumentId: null,

  hydrateDocument: async (documentId) => {
    const db = getLuminaDb();
    const rows = await db.annotations
      .where('documentId')
      .equals(documentId)
      .toArray();
    const { byId, byPage } = buildPageIndex(rows);
    set({ byId, byPage, hydratedDocumentId: documentId });
  },

  createAnnotation: (input) => {
    const now = new Date().toISOString();
    const record: AnnotationRecord = {
      id: crypto.randomUUID(),
      documentId: input.documentId,
      userId: input.userId,
      pageNumber: input.pageNumber,
      type: input.type,
      color: input.color,
      quoteText: input.quoteText ?? null,
      noteMarkdown: input.noteMarkdown ?? null,
      payload: input.payload,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => {
      const existingPageIds = state.byPage[record.pageNumber] ?? [];
      return {
        byId: { ...state.byId, [record.id]: record },
        byPage: {
          ...state.byPage,
          [record.pageNumber]: [...existingPageIds, record.id],
        },
      };
    });

    const db = getLuminaDb();
    void db
      .transaction('rw', db.annotations, db.syncQueue, async () => {
        await db.annotations.put(record);
        await db.syncQueue.add({
          entityType: 'annotation',
          entityId: record.id,
          documentId: record.documentId,
          operation: 'upsert',
          payload: record as unknown as Record<string, unknown>,
          retryCount: 0,
          createdAt: now,
        });
      })
      .then(() => scheduleSyncFlush());

    return record;
  },

  updateAnnotation: (id, patch) => {
    const existing = get().byId[id];
    if (!existing) return;

    const now = new Date().toISOString();
    const updated: AnnotationRecord = {
      ...existing,
      ...patch,
      updatedAt: now,
    };

    set((state) => ({
      byId: { ...state.byId, [id]: updated },
    }));

    const db = getLuminaDb();
    void db
      .transaction('rw', db.annotations, db.syncQueue, async () => {
        await db.annotations.put(updated);
        await db.syncQueue.add({
          entityType: 'annotation',
          entityId: updated.id,
          documentId: updated.documentId,
          operation: 'upsert',
          payload: updated as unknown as Record<string, unknown>,
          retryCount: 0,
          createdAt: now,
        });
      })
      .then(() => scheduleSyncFlush());
  },

  softDeleteAnnotation: (id) => {
    const existing = get().byId[id];
    if (!existing) return;

    const now = new Date().toISOString();
    const tombstoned: AnnotationRecord = {
      ...existing,
      deletedAt: now,
      updatedAt: now,
    };

    set((state) => {
      const nextById = { ...state.byId };
      delete nextById[id];
      const pageList = (state.byPage[existing.pageNumber] ?? []).filter(
        (annId) => annId !== id,
      );
      return {
        byId: nextById,
        byPage: {
          ...state.byPage,
          [existing.pageNumber]: pageList,
        },
      };
    });

    const db = getLuminaDb();
    void db
      .transaction('rw', db.annotations, db.syncQueue, async () => {
        await db.annotations.put(tombstoned);
        await db.syncQueue.add({
          entityType: 'annotation',
          entityId: tombstoned.id,
          documentId: tombstoned.documentId,
          operation: 'delete',
          payload: tombstoned as unknown as Record<string, unknown>,
          retryCount: 0,
          createdAt: now,
        });
      })
      .then(() => scheduleSyncFlush());
  },

  applyRemoteDelta: (record) => {
    set((state) => {
      const current = state.byId[record.id];
      if (current && current.updatedAt >= record.updatedAt) {
        return state;
      }

      if (record.deletedAt !== null) {
        if (!current) return state;
        const nextById = { ...state.byId };
        delete nextById[record.id];
        return {
          byId: nextById,
          byPage: {
            ...state.byPage,
            [current.pageNumber]: (
              state.byPage[current.pageNumber] ?? []
            ).filter((annId) => annId !== record.id),
          },
        };
      }

      const pageIds = state.byPage[record.pageNumber] ?? [];
      const nextPageIds = pageIds.includes(record.id)
        ? pageIds
        : [...pageIds, record.id];

      return {
        byId: { ...state.byId, [record.id]: record },
        byPage: { ...state.byPage, [record.pageNumber]: nextPageIds },
      };
    });
  },

  clear: () => set({ byId: {}, byPage: {}, hydratedDocumentId: null }),
}));
