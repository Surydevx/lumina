import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { resetLuminaDbForTests } from '@/lib/db/dexie';
import { generateDemoPdfBytes } from '@/lib/pdf/demoPdfGenerator';
import {
  exportAnnotatedPdfBytes,
  stripLuminaAnnotationsFromPdf,
} from '@/lib/pdf/exportAnnotatedPdf';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
} from '@/types/domain';

describe('Undo/Redo Engine & Editable Round-Trip PDF Export', () => {
  afterEach(async () => {
    useAnnotationsStore.getState().clear();
    await resetLuminaDbForTests();
  });

  it('undoes and redoes create, recolor, and delete while preserving original UUIDs', () => {
    const store = useAnnotationsStore.getState();

    const created = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Undo test',
      payload: {
        kind: 'highlight',
        style: 'highlight',
        rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.03 }],
      },
    });

    // Recolor to Sky
    useAnnotationsStore
      .getState()
      .updateAnnotation(created.id, { color: HIGHLIGHT_SWATCHES[2].hex });
    expect(useAnnotationsStore.getState().byId[created.id]?.color).toBe(
      HIGHLIGHT_SWATCHES[2].hex,
    );

    // Delete
    useAnnotationsStore.getState().softDeleteAnnotation(created.id);
    expect(useAnnotationsStore.getState().byId[created.id]).toBeUndefined();

    // Undo Delete -> resurrects exact UUID in Sky
    expect(useAnnotationsStore.getState().undo()).toBe(true);
    expect(useAnnotationsStore.getState().byId[created.id]?.color).toBe(
      HIGHLIGHT_SWATCHES[2].hex,
    );

    // Undo Recolor -> reverts to Yellow
    expect(useAnnotationsStore.getState().undo()).toBe(true);
    expect(useAnnotationsStore.getState().byId[created.id]?.color).toBe(
      HIGHLIGHT_SWATCHES[0].hex,
    );

    // Undo Create -> removes annotation
    expect(useAnnotationsStore.getState().undo()).toBe(true);
    expect(useAnnotationsStore.getState().byId[created.id]).toBeUndefined();

    // Redo Create -> restores annotation
    expect(useAnnotationsStore.getState().redo()).toBe(true);
    expect(useAnnotationsStore.getState().byId[created.id]).toBeDefined();
  });

  it('exports editable Lumina PDF /Annots and strips them cleanly on re-import', async () => {
    const sourceBytes = await generateDemoPdfBytes();
    const now = new Date().toISOString();

    const result = await exportAnnotatedPdfBytes({
      sourcePdfBytes: sourceBytes,
      documentTitle: 'Round Trip Study Guide',
      annotations: [
        {
          id: crypto.randomUUID(),
          documentId: LOCAL_DEMO_DOC_ID,
          userId: LOCAL_DEMO_USER_ID,
          pageNumber: 1,
          type: 'highlight',
          color: '#fde047',
          quoteText: 'Editable highlight',
          noteMarkdown: 'Keep editable!',
          payload: {
            kind: 'highlight',
            style: 'highlight',
            rects: [{ x: 0.1, y: 0.2, width: 0.5, height: 0.03 }],
          },
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: crypto.randomUUID(),
          documentId: LOCAL_DEMO_DOC_ID,
          userId: LOCAL_DEMO_USER_ID,
          pageNumber: 1,
          type: 'ink',
          color: '#38bdf8',
          quoteText: null,
          noteMarkdown: null,
          payload: {
            kind: 'ink',
            points: [
              [0.2, 0.5, 0.5],
              [0.4, 0.55, 0.6],
            ],
            strokeWidth: 0.004,
            opacity: 0.9,
          },
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      options: {
        includeHighlights: true,
        includeImages: false,
        includeInk: true,
        includeNotesAppendix: true,
        keepEditableInLumina: true,
      },
    });

    // Exported PDF has 6 original pages + 1 summary page and 2 Lumina /Annots on page 1
    const exportedDoc = await PDFDocument.load(result.bytes);
    expect(exportedDoc.getPageCount()).toBe(7);
    const annotsBefore = exportedDoc
      .getPages()[0]
      .node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    expect(annotsBefore?.size()).toBe(2);

    // Stripping on re-import removes Lumina's /Annots AND trims appendix back to 6 clean pages
    const cleanedBytes = await stripLuminaAnnotationsFromPdf(result.bytes, 6);
    const cleanedDoc = await PDFDocument.load(cleanedBytes);

    // Verify embedded lumina-annotations.json existed on export AND was pruned on strip
    const exportedNames = exportedDoc.catalog
      .lookupMaybe(PDFName.of('Names'), PDFDict)
      ?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict)
      ?.lookupMaybe(PDFName.of('Names'), PDFArray);
    expect(exportedNames?.size() ?? 0).toBeGreaterThanOrEqual(2);

    const cleanedNames = cleanedDoc.catalog
      .lookupMaybe(PDFName.of('Names'), PDFDict)
      ?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict)
      ?.lookupMaybe(PDFName.of('Names'), PDFArray);
    expect(cleanedNames?.size() ?? 0).toBe(0);

    expect(cleanedDoc.getPageCount()).toBe(6);
    const annotsAfter = cleanedDoc
      .getPages()[0]
      .node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    expect(annotsAfter?.size() ?? 0).toBe(0);
  });
});