import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { generateDemoPdfBytes } from '@/lib/pdf/demoPdfGenerator';
import {
  buildPdfCompatibleInkPath,
  exportAnnotatedPdfBytes,
  sanitizeWinAnsi,
} from '@/lib/pdf/exportAnnotatedPdf';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
  type AnnotationRecord,
} from '@/types/domain';

// Minimal valid 1x1 transparent PNG binary for testing real pdfDoc.embedPng
const ONE_BY_ONE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

describe('Milestone 6 — Non-Destructive Annotated PDF Export (pdf-lib)', () => {
  it('sanitizes non-WinAnsi Unicode math/emoji characters safely for StandardFonts', () => {
    const cleaned = sanitizeWinAnsi('Formula: ∫ e^(-x²) dx = √π → ok 🚀 “quotes”');
    expect(cleaned).toContain('integral');
    expect(cleaned).toContain('sqrtpi');
    expect(cleaned).toContain('->');
    expect(cleaned).toContain('"quotes"');
    expect(cleaned).not.toContain('🚀');
  });

  it('builds pdf-lib-safe closed SVG paths using ONLY M, Q, and Z commands', () => {
    const d = buildPdfCompatibleInkPath({
      points: [
        [0.1, 0.2, 0.5],
        [0.25, 0.25, 0.65],
        [0.4, 0.22, 0.55],
      ],
      strokeWidthNorm: 0.005,
      pageWidth: 612,
      pageHeight: 792,
    });

    expect(d.startsWith('M ')).toBe(true);
    expect(d.includes(' Q ')).toBe(true);
    expect(d.endsWith(' Z')).toBe(true);
    expect(d.includes(' T ')).toBe(false);
  });

  it('composites overlapping highlights, embedded PNG image, freehand ink, and notes appendix without mutating source bytes', async () => {
    const sourceBytes = await generateDemoPdfBytes();
    const sourceSnapshot = new Uint8Array(sourceBytes);
    const now = new Date().toISOString();

    const annotations: AnnotationRecord[] = [
      {
        id: crypto.randomUUID(),
        documentId: LOCAL_DEMO_DOC_ID,
        userId: LOCAL_DEMO_USER_ID,
        pageNumber: 1,
        type: 'highlight',
        color: HIGHLIGHT_SWATCHES[0].hex,
        quoteText: 'Immutable binary object streamed on demand',
        noteMarkdown: 'Verify $\\sqrt{\\pi}$ → stays non-destructive 🚀',
        payload: {
          kind: 'highlight',
          rects: [{ x: 0.1, y: 0.22, width: 0.6, height: 0.024 }],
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
        type: 'highlight',
        color: HIGHLIGHT_SWATCHES[3].hex,
        quoteText: 'Overlapping independent highlight',
        noteMarkdown: null,
        payload: {
          kind: 'highlight',
          rects: [{ x: 0.1, y: 0.22, width: 0.6, height: 0.024 }],
        },
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        documentId: LOCAL_DEMO_DOC_ID,
        userId: LOCAL_DEMO_USER_ID,
        pageNumber: 2,
        type: 'image',
        color: '#38bdf8',
        quoteText: null,
        noteMarkdown: 'Architecture diagram',
        payload: {
          kind: 'image',
          rect: { x: 0.2, y: 0.4, width: 0.35, height: 0.2 },
          aspectRatio: 1,
          r2Key: null,
          localBlobKey: 'blob:image:test-png',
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
            [0.15, 0.5, 0.5],
            [0.35, 0.55, 0.7],
            [0.55, 0.5, 0.6],
          ],
          strokeWidth: 0.005,
          opacity: 0.9,
        },
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const pngBlob = new Blob(
      [new Uint8Array(decodeBase64ToBytes(ONE_BY_ONE_PNG_BASE64))],
      { type: 'image/png' },
    );

    const result = await exportAnnotatedPdfBytes({
      sourcePdfBytes: sourceBytes,
      documentTitle: 'Lumina Architecture & Study Guide',
      annotations,
      options: {
        includeHighlights: true,
        includeImages: true,
        includeInk: true,
        includeNotesAppendix: true,
        resolveImageBlob: async () => pngBlob,
      },
    });

    // Hard Invariant 1: Source PDF bytes were never mutated
    expect(sourceBytes).toEqual(sourceSnapshot);

    // Verify exported stats & valid reloadable PDF with appended summary page
    expect(result.stats.highlightsDrawn).toBe(2);
    expect(result.stats.imagesDrawn).toBe(1);
    expect(result.stats.strokesDrawn).toBe(1);
    expect(result.stats.notesExported).toBe(3);

    const reloaded = await PDFDocument.load(result.bytes);
    expect(reloaded.getPageCount()).toBe(7); // 6 original pages + 1 notes summary page
    expect(result.bytes.byteLength).toBeGreaterThan(sourceBytes.byteLength);
  });
});