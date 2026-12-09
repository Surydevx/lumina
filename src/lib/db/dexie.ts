import Dexie, { type EntityTable, type Table } from 'dexie';
import type {
  AnnotationRecord,
  DocumentRecord,
  LocalBlobRecord,
  ReadingStateRecord,
  SyncQueueItem,
} from '@/types/domain';

export class LuminaDatabase extends Dexie {
  documents!: Table<DocumentRecord, string>;
  annotations!: Table<AnnotationRecord, string>;
  readingStates!: Table<ReadingStateRecord, string>;
  syncQueue!: EntityTable<SyncQueueItem, 'id'>;
  localBlobs!: Table<LocalBlobRecord, string>;

  constructor(name = 'LuminaLocalDB') {
    super(name);

    this.version(1).stores({
      documents: 'id, userId, updatedAt, *tags',
      annotations: 'id, documentId, [documentId+pageNumber], updatedAt, deletedAt',
      readingStates: 'id, &documentId, userId, updatedAt',
      syncQueue: '++id, entityType, entityId, documentId, createdAt',
      localBlobs: 'key, documentId, kind, uploadedToR2',
    });
  }
}

let dbInstance: LuminaDatabase | null = null;

export function getLuminaDb(): LuminaDatabase {
  if (!dbInstance) {
    dbInstance = new LuminaDatabase();
  }
  return dbInstance;
}

export async function resetLuminaDbForTests(): Promise<void> {
  if (dbInstance) {
    await dbInstance.delete();
    dbInstance.close();
    dbInstance = null;
  }
}
