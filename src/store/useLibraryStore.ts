import { create } from 'zustand';
import { getLuminaDb } from '@/lib/db/dexie';
import { scheduleSyncFlush } from '@/lib/db/syncEngine';
import type { DocumentRecord, ReadingStateRecord } from '@/types/domain';

export type LibraryViewMode = 'grid' | 'list';

interface LibraryState {
  documents: DocumentRecord[];
  readingStatesByDocId: Record<string, ReadingStateRecord>;
  viewMode: LibraryViewMode;
  selectedTag: string | null;
  searchQuery: string;
  isHydrated: boolean;

  hydrateLibrary: () => Promise<void>;
  setViewMode: (mode: LibraryViewMode) => void;
  setSelectedTag: (tag: string | null) => void;
  setSearchQuery: (query: string) => void;
  upsertDocument: (doc: DocumentRecord) => Promise<void>;
  updateDocumentTags: (docId: string, tags: string[]) => Promise<void>;
  setLocalThumbnailKey: (docId: string, thumbKey: string) => void;
  removeDocument: (docId: string) => Promise<void>;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  documents: [],
  readingStatesByDocId: {},
  viewMode: 'grid',
  selectedTag: null,
  searchQuery: '',
  isHydrated: false,

  hydrateLibrary: async () => {
    const db = getLuminaDb();
    const [docs, states] = await Promise.all([
      db.documents.orderBy('updatedAt').reverse().toArray(),
      db.readingStates.toArray(),
    ]);

    const stateMap: Record<string, ReadingStateRecord> = {};
    for (const s of states) {
      stateMap[s.documentId] = s;
    }

    set({
      documents: docs,
      readingStatesByDocId: stateMap,
      isHydrated: true,
    });
  },

  setViewMode: (mode) => set({ viewMode: mode }),
  setSelectedTag: (tag) => set({ selectedTag: tag }),
  setSearchQuery: (query) => set({ searchQuery: query }),

  upsertDocument: async (doc) => {
    const db = getLuminaDb();
    await db.documents.put(doc);
    set((state) => {
      const filtered = state.documents.filter((d) => d.id !== doc.id);
      return { documents: [doc, ...filtered] };
    });
  },

  updateDocumentTags: async (docId, tags) => {
    const cleanTags = Array.from(
      new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
    );
    const existing = get().documents.find((d) => d.id === docId);
    if (!existing) return;

    const now = new Date().toISOString();
    const updated: DocumentRecord = {
      ...existing,
      tags: cleanTags,
      updatedAt: now,
    };

    set((state) => ({
      documents: state.documents.map((d) => (d.id === docId ? updated : d)),
    }));

    const db = getLuminaDb();
    await db.transaction('rw', db.documents, db.syncQueue, async () => {
      await db.documents.put(updated);
      await db.syncQueue.add({
        entityType: 'document',
        entityId: docId,
        documentId: docId,
        operation: 'upsert',
        payload: updated as unknown as Record<string, unknown>,
        retryCount: 0,
        createdAt: now,
      });
    });

    scheduleSyncFlush();
  },

  setLocalThumbnailKey: (docId, thumbKey) => {
    set((state) => ({
      documents: state.documents.map((d) =>
        d.id === docId ? { ...d, localThumbnailBlobKey: thumbKey } : d,
      ),
    }));
  },

  removeDocument: async (docId) => {
    const now = new Date().toISOString();
    const db = getLuminaDb();
    await db.transaction(
      'rw',
      db.documents,
      db.annotations,
      db.readingStates,
      db.localBlobs,
      db.syncQueue,
      async () => {
        await db.documents.delete(docId);
        await db.annotations.where('documentId').equals(docId).delete();
        await db.readingStates.where('documentId').equals(docId).delete();
        await db.localBlobs.where('documentId').equals(docId).delete();
        await db.syncQueue.add({
          entityType: 'document',
          entityId: docId,
          documentId: docId,
          operation: 'delete',
          payload: { id: docId },
          retryCount: 0,
          createdAt: now,
        });
      },
    );

    set((state) => {
      const nextStates = { ...state.readingStatesByDocId };
      delete nextStates[docId];
      return {
        documents: state.documents.filter((d) => d.id !== docId),
        readingStatesByDocId: nextStates,
      };
    });

    scheduleSyncFlush();
  },
}));
