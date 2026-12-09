import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getLuminaDb } from '@/lib/db/dexie';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
  type AnnotationRecord,
  type DocumentRecord,
  type ReadingStateRecord,
} from '@/types/domain';

interface DemoPageSpec {
  chapter: string;
  heading: string;
  paragraphs: string[];
  formulaNote: string;
}

const DEMO_PAGES: readonly DemoPageSpec[] = [
  {
    chapter: 'CHAPTER 01 — ARCHITECTURE',
    heading: 'Lumina: Local-First, Zero-Lag PDF Study Systems',
    paragraphs: [
      'Lumina treats every PDF file as an immutable binary object streamed on demand via HTTP Range Requests. Original bytes are never mutated during study sessions, guaranteeing zero corruption across thousands of edits.',
      'All annotations — highlights, pasted diagrams, vector ink strokes, and LaTeX margin notes — live as independent JSON records in IndexedDB and Postgres. Every annotation receives its own immutable UUID and never merges with adjacent or overlapping marks.',
      'Try selecting overlapping phrases across these lines in Milestone 3, pasting technical diagrams with Ctrl/Cmd + V in Milestone 4, or toggling OLED Noir Dark Mode to inspect smart canvas-only inversion.',
    ],
    formulaNote: 'Normalized Coordinate Invariant: x_norm = (x_client - x_page) / W_page in [0, 1]',
  },
  {
    chapter: 'CHAPTER 02 — VIRTUALIZATION',
    heading: 'Memory-Bounded Rendering at 1,000+ Pages',
    paragraphs: [
      'Rendering every page of a dense textbook simultaneously exhausts mobile and desktop GPU memory. Lumina mounts strictly visiblePages +/- 2 canvas elements inside a virtualized viewport powered by TanStack Virtual.',
      'Whenever a page scrolls outside the overscan window or the user changes zoom level, in-flight PDF.js render tasks are immediately cancelled and offscreen canvas backing stores are zeroed to reclaim VRAM.',
      'Page dimensions are resolved progressively so opening a thousand-page monograph begins rendering page one within milliseconds while preserving smooth scrollbar geometry.',
    ],
    formulaNote: 'Active Canvas Budget: N_mounted <= N_visible + 4, DPR_cap = min(devicePixelRatio, 2)',
  },
  {
    chapter: 'CHAPTER 03 — COORDINATE GEOMETRY',
    heading: 'Device-Independent Normalized Annotation Space',
    paragraphs: [
      'Storing pixel coordinates couples highlights to a single screen resolution and zoom factor. Instead, Lumina projects every DOM selection rectangle into unit page space [0.0, 1.0] x [0.0, 1.0].',
      'When viewed on a 375px phone, a 1440px laptop, or a 4K studio monitor at 250% zoom, normalized coordinates scale linearly against native PDF viewport dimensions without sub-pixel drift.',
      'During non-destructive PDF export via pdf-lib, top-left normalized rectangles transform cleanly into bottom-left PDF point coordinates: y_pdf = (1 - y_norm - h_norm) * H_pts.',
    ],
    formulaNote: 'Export Transform: (x_pt, y_pt) = (x_norm * W_pts, (1 - y_norm - h_norm) * H_pts)',
  },
  {
    chapter: 'CHAPTER 04 — ANTI-MERGE ISOLATION',
    heading: 'Eliminating the Moon+ Highlight Merging Bug',
    paragraphs: [
      'Many legacy readers collapse touching or overlapping highlights into a single geometric union. Doing so destroys independent color coding, deletes nested notes, and makes removing a sub-highlight impossible.',
      'In Lumina, each highlight operation allocates a distinct crypto.randomUUID() record. Adjacent words highlighted in Yellow and Sky remain completely separate entities with independent colors, notes, and delete controls.',
      'Even two highlights covering the exact same sentence preserve separate DOM layers and deterministic hit-testing so clicking selects only the targeted annotation UUID.',
    ],
    formulaNote: 'Isolation Guarantee: for all i != j, id(A_i) != id(A_j) and union(A_i, A_j) is forbidden.',
  },
  {
    chapter: 'CHAPTER 05 — VECTOR INK & MATH',
    heading: 'Pressure-Aware Freehand Strokes and KaTeX Notes',
    paragraphs: [
      'Freehand annotations capture pointer samples as normalized [x, y, pressure] tuples and render silky variable-width SVG polygons via perfect-freehand without raster blur at high zoom levels.',
      'Margin notes live in a collapsible page-synced drawer supporting full Markdown syntax alongside inline and display LaTeX equations rendered crisply by KaTeX.',
      'Because notes reference their parent annotation UUID, selecting any margin note jumps directly to its page and highlights the corresponding passage.',
    ],
    formulaNote: 'Gaussian Integral Example: integral from -inf to +inf of exp(-x^2) dx = sqrt(pi)',
  },
  {
    chapter: 'CHAPTER 06 — SYNC & SECURITY',
    heading: 'Zero-Trust Object Storage and Realtime Deltas',
    paragraphs: [
      'Optimistic mutations commit to Zustand and Dexie.js in under one millisecond, keeping drawing and highlighting completely immune to network jitter or offline flight mode.',
      'A debounced background sync queue flushes batched upserts and soft-delete tombstones to Supabase, where Postgres Row-Level Security verifies auth.uid() = user_id on every operation.',
      'Cloudflare R2 credentials remain strictly server-side; clients receive short-lived presigned URLs only after server verification of session identity and document ownership.',
    ],
    formulaNote: 'Zero-Trust Key Scope: r2_key = {user_id}/{document_id}/source.pdf',
  },
];

function wrapText(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxCharsPerLine && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

/**
 * Generates an immutable, selectable multi-page study PDF entirely client-side
 * so Local-Only Demo Mode is testable immediately without external network files.
 */
export async function generateDemoPdfBytes(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('Lumina Architecture & Study Guide');
  pdfDoc.setAuthor('Lumina Systems');
  pdfDoc.setSubject('Local-First PDF Study Demo');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const pageWidth = 612; // US Letter points
  const pageHeight = 792;
  const marginX = 56;

  DEMO_PAGES.forEach((spec, index) => {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    let cursorY = pageHeight - 64;

    // Header label
    page.drawText(spec.chapter, {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: rgb(0.42, 0.45, 0.52),
    });

    page.drawText(`Page ${index + 1} of ${DEMO_PAGES.length}`, {
      x: pageWidth - marginX - 68,
      y: cursorY,
      size: 10,
      font: fontRegular,
      color: rgb(0.45, 0.45, 0.5),
    });

    cursorY -= 32;

    // Main title
    const titleLines = wrapText(spec.heading, 42);
    for (const line of titleLines) {
      page.drawText(line, {
        x: marginX,
        y: cursorY,
        size: 20,
        font: fontBold,
        color: rgb(0.08, 0.09, 0.12),
      });
      cursorY -= 26;
    }

    // Subtle divider rule
    cursorY -= 6;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: pageWidth - marginX, y: cursorY },
      thickness: 1,
      color: rgb(0.84, 0.86, 0.9),
    });
    cursorY -= 28;

    // Body paragraphs
    for (const paragraph of spec.paragraphs) {
      const lines = wrapText(paragraph, 74);
      for (const line of lines) {
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 11.5,
          font: fontRegular,
          color: rgb(0.16, 0.17, 0.2),
        });
        cursorY -= 18;
      }
      cursorY -= 14;
    }

    // Callout formula box
    cursorY -= 8;
    const boxHeight = 54;
    page.drawRectangle({
      x: marginX,
      y: cursorY - boxHeight + 14,
      width: pageWidth - marginX * 2,
      height: boxHeight,
      color: rgb(0.95, 0.96, 0.98),
      borderColor: rgb(0.82, 0.85, 0.9),
      borderWidth: 1,
    });

    page.drawText('SYSTEM INVARIANT', {
      x: marginX + 14,
      y: cursorY - 4,
      size: 8.5,
      font: fontBold,
      color: rgb(0.35, 0.38, 0.45),
    });

    page.drawText(spec.formulaNote, {
      x: marginX + 14,
      y: cursorY - 22,
      size: 9.5,
      font: fontMono,
      color: rgb(0.12, 0.14, 0.2),
    });

    // Footer
    page.drawText('Lumina — Local-First Zero-Lag Study Engine', {
      x: marginX,
      y: 36,
      size: 9,
      font: fontRegular,
      color: rgb(0.52, 0.54, 0.58),
    });
  });

  return pdfDoc.save();
}

/**
 * Idempotently seeds IndexedDB with the generated multi-page demo PDF,
 * initial reading state, and two non-merged sample highlights when running locally.
 */
export async function ensureDemoSeeded(): Promise<DocumentRecord> {
  const db = getLuminaDb();
  const existing = await db.documents.get(LOCAL_DEMO_DOC_ID);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const pdfBytes = await generateDemoPdfBytes();
  const pdfBlob = new Blob([new Uint8Array(pdfBytes)], {
    type: 'application/pdf',
  });
  const pdfBlobKey = `blob:pdf:${LOCAL_DEMO_DOC_ID}`;

  const demoDoc: DocumentRecord = {
    id: LOCAL_DEMO_DOC_ID,
    userId: LOCAL_DEMO_USER_ID,
    title: 'Lumina Architecture & Study Guide',
    fileName: 'lumina-architecture-guide.pdf',
    fileSize: pdfBytes.byteLength,
    pageCount: DEMO_PAGES.length,
    r2Key: `${LOCAL_DEMO_USER_ID}/${LOCAL_DEMO_DOC_ID}/source.pdf`,
    thumbnailR2Key: null,
    localPdfBlobKey: pdfBlobKey,
    localThumbnailBlobKey: null,
    tags: ['architecture', 'local-first', 'demo'],
    createdAt: now,
    updatedAt: now,
  };

  const demoReadingState: ReadingStateRecord = {
    id: crypto.randomUUID(),
    documentId: LOCAL_DEMO_DOC_ID,
    userId: LOCAL_DEMO_USER_ID,
    currentPage: 1,
    scrollRatio: 0,
    zoomLevel: 1.0,
    themeMode: 'dark',
    updatedAt: now,
  };

  // Seed two intentionally separate highlights demonstrating the Anti-Merge invariant
  const sampleAnnotations: AnnotationRecord[] = [
    {
      id: crypto.randomUUID(),
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Lumina treats every PDF file as an immutable binary object streamed on demand.',
      noteMarkdown:
        'Core storage invariant: never mutate source PDFs in R2.\n\n$$x_{\\text{norm}} = \\frac{x_{\\text{client}} - x_{\\text{page}}}{W_{\\text{page}}} \\in [0, 1]$$',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.091, y: 0.214, width: 0.81, height: 0.02 }],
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
      color: HIGHLIGHT_SWATCHES[2].hex,
      quoteText: 'Every annotation receives its own immutable UUID and never merges.',
      noteMarkdown: 'Anti-Moon+ guarantee verified via independent `data-annotation-id` layers.',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.091, y: 0.285, width: 0.78, height: 0.02 }],
      },
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  await db.transaction(
    'rw',
    db.documents,
    db.localBlobs,
    db.readingStates,
    db.annotations,
    async () => {
      // Re-check inside transaction to stay strictly idempotent under React StrictMode
      const alreadyExists = await db.documents.get(LOCAL_DEMO_DOC_ID);
      if (alreadyExists) return;

      await db.localBlobs.put({
        key: pdfBlobKey,
        documentId: LOCAL_DEMO_DOC_ID,
        kind: 'pdf',
        mimeType: 'application/pdf',
        blob: pdfBlob,
        uploadedToR2: false,
        r2Key: demoDoc.r2Key,
        createdAt: now,
      });
      await db.documents.put(demoDoc);
      await db.readingStates.put(demoReadingState);
      await db.annotations.bulkPut(sampleAnnotations);
    },
  );

  return (await db.documents.get(LOCAL_DEMO_DOC_ID)) ?? demoDoc;
}
