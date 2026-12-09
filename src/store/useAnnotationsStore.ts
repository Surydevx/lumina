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

type HistoryEntry =
  | { kind: 'create'; record: AnnotationRecord }
  | { kind: 'update'; before: AnnotationRecord; after: AnnotationRecord }
  | { kind: 'delete'; before: AnnotationRecord };

const MAX_HISTORY = 100;

interface AnnotationsState {
  byId: Record<string, AnnotationRecord>;
  byPage: Record<number, string[]>;
  hydratedDocumentId: string | null;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];

  hydrateDocument: (documentId: string) => Promise<void>;
  createAnnotation: (input: CreateAnnotationInput) => AnnotationRecord;
  updateAnnotation: (
    id: string,
    patch: Partial<
      Pick<AnnotationRecord, 'color' | 'noteMarkdown' | 'quoteText' | 'payload'>
    >,
  ) => void;
  softDeleteAnnotation: (id: string) => void;
  undo: () => boolean;
  redo: () => boolean;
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

function persistAnnotationMutation(
  record: AnnotationRecord,
  operation: 'upsert' | 'delete',
): void {
  const db = getLuminaDb();
  const now = record.updatedAt;
  void db
    .transaction('rw', db.annotations, db.syncQueue, async () => {
      await db.annotations.put(record);
      await db.syncQueue.add({
        entityType: 'annotation',
        entityId: record.id,
        documentId: record.documentId,
        operation,
        payload: record as unknown as Record<string, unknown>,
        retryCount: 0,
        createdAt: now,
      });
    })
    .then(() => scheduleSyncFlush());
}

function pushHistory(
  stack: HistoryEntry[],
  entry: HistoryEntry,
): HistoryEntry[] {
  const next = [...stack, entry];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

export const useAnnotationsStore = create<AnnotationsState>((set, get) => ({
  byId: {},
  byPage: {},
  hydratedDocumentId: null,
  undoStack: [],
  redoStack: [],

  hydrateDocument: async (documentId) => {
    const db = getLuminaDb();
    const rows = await db.annotations
      .where('documentId')
      .equals(documentId)
      .toArray();
    const { byId, byPage } = buildPageIndex(rows);
    set({
      byId,
      byPage,
      hydratedDocumentId: documentId,
      undoStack: [],
      redoStack: [],
    });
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
        undoStack: pushHistory(state.undoStack, { kind: 'create', record }),
        redoStack: [],
      };
    });

    persistAnnotationMutation(record, 'upsert');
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
      undoStack: pushHistory(state.undoStack, {
        kind: 'update',
        before: existing,
        after: updated,
      }),
      redoStack: [],
    }));

    persistAnnotationMutation(updated, 'upsert');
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
        undoStack: pushHistory(state.undoStack, {
          kind: 'delete',
          before: existing,
        }),
        redoStack: [],
      };
    });

    persistAnnotationMutation(tombstoned, 'delete');
  },

  undo: () => {
    const state = get();
    if (state.undoStack.length === 0) return false;

    const entry = state.undoStack[state.undoStack.length - 1];
    const nextUndo = state.undoStack.slice(0, -1);
    const nextRedo = pushHistory(state.redoStack, entry);
    const now = new Date().toISOString();

    if (entry.kind === 'create') {
      const tombstoned: AnnotationRecord = {
        ...entry.record,
        deletedAt: now,
        updatedAt: now,
      };
      set((s) => {
        const nextById = { ...s.byId };
        delete nextById[entry.record.id];
        return {
          byId: nextById,
          byPage: {
            ...s.byPage,
            [entry.record.pageNumber]: (
              s.byPage[entry.record.pageNumber] ?? []
            ).filter((id) => id !== entry.record.id),
          },
          undoStack: nextUndo,
          redoStack: nextRedo,
        };
      });
      persistAnnotationMutation(tombstoned, 'delete');
      return true;
    }

    if (entry.kind === 'update') {
      const restored: AnnotationRecord = {
        ...entry.before,
        updatedAt: now,
      };
      set((s) => ({
        byId: { ...s.byId, [restored.id]: restored },
        undoStack: nextUndo,
        redoStack: nextRedo,
      }));
      persistAnnotationMutation(restored, 'upsert');
      return true;
    }

    // Undo a deletion -> resurrect exact original UUID
    const resurrected: AnnotationRecord = {
      ...entry.before,
      deletedAt: null,
      updatedAt: now,
    };
    set((s) => {
      const pageList = s.byPage[resurrected.pageNumber] ?? [];
      return {
        byId: { ...s.byId, [resurrected.id]: resurrected },
        byPage: {
          ...s.byPage,
          [resurrected.pageNumber]: pageList.includes(resurrected.id)
            ? pageList
            : [...pageList, resurrected.id],
        },
        undoStack: nextUndo,
        redoStack: nextRedo,
      };
    });
    persistAnnotationMutation(resurrected, 'upsert');
    return true;
  },

  redo: () => {
    const state = get();
    if (state.redoStack.length === 0) return false;

    const entry = state.redoStack[state.redoStack.length - 1];
    const nextRedo = state.redoStack.slice(0, -1);
    const nextUndo = pushHistory(state.undoStack, entry);
    const now = new Date().toISOString();

    if (entry.kind === 'create') {
      const restored: AnnotationRecord = {
        ...entry.record,
        deletedAt: null,
        updatedAt: now,
      };
      set((s) => {
        const pageList = s.byPage[restored.pageNumber] ?? [];
        return {
          byId: { ...s.byId, [restored.id]: restored },
          byPage: {
            ...s.byPage,
            [restored.pageNumber]: pageList.includes(restored.id)
              ? pageList
              : [...pageList, restored.id],
          },
          undoStack: nextUndo,
          redoStack: nextRedo,
        };
      });
      persistAnnotationMutation(restored, 'upsert');
      return true;
    }

    if (entry.kind === 'update') {
      const reapplied: AnnotationRecord = {
        ...entry.after,
        updatedAt: now,
      };
      set((s) => ({
        byId: { ...s.byId, [reapplied.id]: reapplied },
        undoStack: nextUndo,
        redoStack: nextRedo,
      }));
      persistAnnotationMutation(reapplied, 'upsert');
      return true;
    }

    const tombstoned: AnnotationRecord = {
      ...entry.before,
      deletedAt: now,
      updatedAt: now,
    };
    set((s) => {
      const nextById = { ...s.byId };
      delete nextById[entry.before.id];
      return {
        byId: nextById,
        byPage: {
          ...s.byPage,
          [entry.before.pageNumber]: (
            s.byPage[entry.before.pageNumber] ?? []
          ).filter((id) => id !== entry.before.id),
        },
        undoStack: nextUndo,
        redoStack: nextRedo,
      };
    });
    persistAnnotationMutation(tombstoned, 'delete');
    return true;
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

  clear: () =>
    set({
      byId: {},
      byPage: {},
      hydratedDocumentId: null,
      undoStack: [],
      redoStack: [],
    }),
}));