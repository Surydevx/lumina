import { afterEach, describe, expect, it } from 'vitest';
import { getLuminaDb, resetLuminaDbForTests } from '@/lib/db/dexie';
import {
  ensureDemoSeeded,
  generateDemoPdfBytes,
} from '@/lib/pdf/demoPdfGenerator';
import { getAppMode, isSupabaseConfigured } from '@/lib/supabase/config';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
} from '@/types/domain';

describe('Milestone 1 — Local-First Scaffold & Demo Fallback', () => {
  afterEach(async () => {
    useAnnotationsStore.getState().clear();
    await resetLuminaDbForTests();
  });

  it('boots in local-demo mode when Supabase env vars are absent', () => {
    expect(isSupabaseConfigured()).toBe(false);
    expect(getAppMode()).toBe('local-demo');
  });

  it('generates a valid multi-page demo PDF binary with %PDF header', async () => {
    const bytes = await generateDemoPdfBytes();
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(2000);
  });

  it('seeds IndexedDB idempotently with document, blob, reading state, and independent annotations', async () => {
    const first = await ensureDemoSeeded();
    const second = await ensureDemoSeeded();

    expect(first.id).toBe(LOCAL_DEMO_DOC_ID);
    expect(second.id).toBe(LOCAL_DEMO_DOC_ID);

    const db = getLuminaDb();
    const docs = await db.documents.toArray();
    const blobs = await db.localBlobs.toArray();
    const annotations = await db.annotations.toArray();
    const readingStates = await db.readingStates.toArray();

    expect(docs).toHaveLength(1);
    expect(blobs).toHaveLength(1);
    expect(readingStates).toHaveLength(1);
    expect(annotations).toHaveLength(2);
    expect(annotations[0].id).not.toBe(annotations[1].id);
  });

  it('never merges overlapping annotations in Zustand store and preserves independent deletion', async () => {
    const store = useAnnotationsStore.getState();
    const identicalRect = [{ x: 0.1, y: 0.2, width: 0.5, height: 0.03 }];

    const a = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Identical overlapping text',
      payload: { kind: 'highlight', rects: identicalRect },
    });

    const b = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[3].hex,
      quoteText: 'Identical overlapping text',
      payload: { kind: 'highlight', rects: identicalRect },
    });

    expect(a.id).not.toBe(b.id);
    expect(useAnnotationsStore.getState().byPage[1]).toEqual([a.id, b.id]);

    useAnnotationsStore.getState().softDeleteAnnotation(a.id);

    const afterDelete = useAnnotationsStore.getState();
    expect(afterDelete.byId[a.id]).toBeUndefined();
    expect(afterDelete.byId[b.id]).toBeDefined();
    expect(afterDelete.byId[b.id].color).toBe(HIGHLIGHT_SWATCHES[3].hex);
  });
});
