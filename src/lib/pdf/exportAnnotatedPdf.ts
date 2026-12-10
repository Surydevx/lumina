import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  rgb,
  type PDFPage,
  type PDFRef,
  type RGB,
} from 'pdf-lib';
import { getStroke } from 'perfect-freehand';
import { getLuminaDb } from '@/lib/db/dexie';
import { normalizedRectToPdfPoints } from '@/lib/pdf/normalizeCoords';
import { getAppMode } from '@/lib/supabase/config';
import type { AnnotationRecord, InkPoint } from '@/types/domain';

export const LUMINA_SIDECAR_FILENAME = 'lumina-annotations.json';
export const LUMINA_ANNOT_AUTHOR = 'Lumina';

export interface LuminaSidecarManifest {
  version: 1;
  documentTitle: string;
  originalPageCount: number;
  exportedAt: string;
  annotations: AnnotationRecord[];
}

export interface ExportPdfOptions {
  includeHighlights: boolean;
  includeImages: boolean;
  includeInk: boolean;
  includeNotesAppendix: boolean;
  /** Default true: writes standard PDF /Annots + Lumina sidecar so re-uploading restores 100% editable annotations */
  keepEditableInLumina?: boolean;
  onProgress?: (percent: number, stage: string) => void;
  resolveImageBlob?: (annotation: AnnotationRecord) => Promise<Blob | null>;
}

export interface ExportPdfResult {
  bytes: Uint8Array;
  stats: {
    highlightsDrawn: number;
    imagesDrawn: number;
    strokesDrawn: number;
    notesExported: number;
    totalPages: number;
  };
}

function parseHexRgbTuple(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return [0.99, 0.88, 0.28];
  }

  return [
    Number.parseInt(expanded.slice(0, 2), 16) / 255,
    Number.parseInt(expanded.slice(2, 4), 16) / 255,
    Number.parseInt(expanded.slice(4, 6), 16) / 255,
  ];
}

export function hexToPdfRgb(hex: string): RGB {
  const [r, g, b] = parseHexRgbTuple(hex);
  return rgb(r, g, b);
}

export function sanitizeWinAnsi(input: string): string {
  const replacements: ReadonlyArray<[RegExp, string]> = [
    [/[\u2018\u2019]/g, "'"],
    [/[\u201C\u201D]/g, '"'],
    [/[\u2013\u2014]/g, '-'],
    [/\u2026/g, '...'],
    [/\u2192/g, '->'],
    [/\u2190/g, '<-'],
    [/\u2264/g, '<='],
    [/\u2265/g, '>='],
    [/\u2260/g, '!='],
    [/\u00D7/g, 'x'],
    [/\u00B1/g, '+/-'],
    [/\u03C0/g, 'pi'],
    [/\u221E/g, 'inf'],
    [/\u221A/g, 'sqrt'],
    [/\u2211/g, 'sum'],
    [/\u222B/g, 'integral'],
  ];

  let text = input;
  for (const [pattern, replacement] of replacements) {
    text = text.replace(pattern, replacement);
  }

  return text.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '');
}

export function buildPdfCompatibleInkPath(params: {
  points: readonly InkPoint[];
  strokeWidthNorm: number;
  pageWidth: number;
  pageHeight: number;
}): string {
  const { points, strokeWidthNorm, pageWidth, pageHeight } = params;
  if (points.length === 0 || pageWidth <= 0 || pageHeight <= 0) {
    return '';
  }

  const scaled = points.map(([x, y, p]) => [
    x * pageWidth,
    y * pageHeight,
    p,
  ]);
  if (scaled.length === 1) {
    scaled.push([scaled[0][0] + 0.01, scaled[0][1] + 0.01, scaled[0][2]]);
  }

  const outline = getStroke(scaled, {
    size: Math.max(1.2, strokeWidthNorm * pageWidth),
    thinning: 0.45,
    smoothing: 0.55,
    streamline: 0.5,
    simulatePressure: false,
    easing: (t) => t,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  });

  if (outline.length < 3) return '';

  const first = outline[0];
  const second = outline[1];
  const startMidX = (first[0] + second[0]) / 2;
  const startMidY = (first[1] + second[1]) / 2;

  let d = `M ${startMidX.toFixed(2)} ${startMidY.toFixed(2)}`;

  for (let i = 1; i < outline.length; i += 1) {
    const curr = outline[i];
    const next = outline[(i + 1) % outline.length];
    const midX = (curr[0] + next[0]) / 2;
    const midY = (curr[1] + next[1]) / 2;
    d += ` Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }

  d += ` Q ${first[0].toFixed(2)} ${first[1].toFixed(2)} ${startMidX.toFixed(2)} ${startMidY.toFixed(2)} Z`;
  return d;
}

async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Failed to read Blob as ArrayBuffer.'));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error('FileReader failed to read Blob.'));
    reader.readAsArrayBuffer(blob);
  });
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

async function transcodeBlobToPngBytes(blob: Blob): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      canvas.width = Math.max(1, bitmap.width);
      canvas.height = Math.max(1, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return null;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
    } else {
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = objectUrl;
        });
        canvas.width = Math.max(1, img.naturalWidth);
        canvas.height = Math.max(1, img.naturalHeight);
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((out) => resolve(out), 'image/png'),
    );
    if (!pngBlob) return null;
    return readBlobAsUint8Array(pngBlob);
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function defaultResolveImageBlob(
  annotation: AnnotationRecord,
): Promise<Blob | null> {
  if (annotation.payload.kind !== 'image') return null;
  const db = getLuminaDb();
  const local = await db.localBlobs.get(annotation.payload.localBlobKey);
  if (local) return local.blob;

  if (annotation.payload.r2Key && getAppMode() === 'cloud') {
    try {
      const presign = await fetch('/api/storage/presign-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: annotation.documentId,
          key: annotation.payload.r2Key,
        }),
      });
      if (!presign.ok) return null;
      const { url } = (await presign.json()) as { url?: string };
      if (!url) return null;
      const res = await fetch(url);
      if (!res.ok) return null;
      return res.blob();
    } catch {
      return null;
    }
  }
  return null;
}

function appendPageAnnotation(
  pdfDoc: PDFDocument,
  page: PDFPage,
  annotRef: PDFRef,
): void {
  const annotsKey = PDFName.of('Annots');
  let annots = page.node.lookupMaybe(annotsKey, PDFArray);
  if (!annots) {
    annots = pdfDoc.context.obj([]);
    page.node.set(annotsKey, annots);
  }
  annots.push(annotRef);
}

function wrapNoteLines(text: string, maxChars: number): string[] {
  const safe = sanitizeWinAnsi(text);
  const paragraphs = safe.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxChars && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export async function loadImmutableSourcePdfBytes(params: {
  documentId: string;
  localPdfBlobKey: string | null;
}): Promise<Uint8Array> {
  const db = getLuminaDb();
  if (params.localPdfBlobKey) {
    const localRec = await db.localBlobs.get(params.localPdfBlobKey);
    if (localRec) {
      return readBlobAsUint8Array(localRec.blob);
    }
  }

  if (getAppMode() === 'cloud') {
    const presign = await fetch('/api/storage/presign-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId: params.documentId }),
    });
    if (!presign.ok) {
      throw new Error('Could not authorize PDF download.');
    }
    const { url } = (await presign.json()) as { url?: string };
    if (!url) throw new Error('Presigned PDF URL missing.');
    const pdfRes = await fetch(url);
    if (!pdfRes.ok) throw new Error('Failed to fetch immutable PDF.');
    return new Uint8Array(await pdfRes.arrayBuffer());
  }

  throw new Error('Source PDF binary was not found in local cache.');
}

function decodePdfTextObj(obj: unknown): string | null {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return obj.decodeText();
  }
  return null;
}

function pruneLuminaEmbeddedFilesTree(node: PDFDict): void {
  const namesArr = node.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (namesArr) {
    for (let i = namesArr.size() - 2; i >= 0; i -= 2) {
      const name = decodePdfTextObj(namesArr.lookup(i));
      if (
        name &&
        (name === LUMINA_SIDECAR_FILENAME || name.startsWith('lumina-img-'))
      ) {
        namesArr.remove(i + 1);
        namesArr.remove(i);
      }
    }
  }

  const kidsArr = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  if (kidsArr) {
    for (let i = 0; i < kidsArr.size(); i += 1) {
      const kid = kidsArr.lookupMaybe(i, PDFDict);
      if (kid) pruneLuminaEmbeddedFilesTree(kid);
    }
  }
}

/**
 * Strips ONLY Lumina-authored PDF `/Annots` (tagged `/T (Lumina)`) and any
 * appended Notes Summary pages so a re-uploaded Lumina PDF opens cleanly with
 * 100% editable, recolorable, and deletable native Lumina overlays.
 */
export async function stripLuminaAnnotationsFromPdf(
  pdfBytes: Uint8Array,
  originalPageCount?: number,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(new Uint8Array(pdfBytes), {
    ignoreEncryption: true,
  });

  if (
    typeof originalPageCount === 'number' &&
    originalPageCount > 0 &&
    pdfDoc.getPageCount() > originalPageCount
  ) {
    for (let i = pdfDoc.getPageCount() - 1; i >= originalPageCount; i -= 1) {
      pdfDoc.removePage(i);
    }
  }

  const annotsKey = PDFName.of('Annots');
  const titleKey = PDFName.of('T');

  for (const page of pdfDoc.getPages()) {
    const annots = page.node.lookupMaybe(annotsKey, PDFArray);
    if (!annots) continue;

    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (!annot) continue;
      const tVal = annot.lookupMaybe(titleKey, PDFString);
      if (tVal && tVal.decodeText() === LUMINA_ANNOT_AUTHOR) {
        annots.remove(i);
      }
    }
  }

  // Prune stale Lumina sidecar & image attachments so repeated round-trips never bloat PDF size
  const catalogNames = pdfDoc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const embeddedFiles = catalogNames?.lookupMaybe(
    PDFName.of('EmbeddedFiles'),
    PDFDict,
  );
  if (embeddedFiles) {
    pruneLuminaEmbeddedFilesTree(embeddedFiles);
  }

  return pdfDoc.save();
}

export async function exportAnnotatedPdfBytes(params: {
  sourcePdfBytes: Uint8Array;
  documentTitle: string;
  annotations: readonly AnnotationRecord[];
  options: ExportPdfOptions;
}): Promise<ExportPdfResult> {
  const { sourcePdfBytes, documentTitle, annotations, options } = params;
  const resolveImage = options.resolveImageBlob ?? defaultResolveImageBlob;
  const keepEditable = options.keepEditableInLumina ?? true;

  options.onProgress?.(10, 'Loading immutable PDF copy…');
  const clonedSource = new Uint8Array(sourcePdfBytes);
  const pdfDoc = await PDFDocument.load(clonedSource, {
    ignoreEncryption: true,
  });

  const pages = pdfDoc.getPages();
  const originalPageCount = pages.length;
  const active = annotations
    .filter((a) => a.deletedAt === null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  let highlightsDrawn = 0;
  let imagesDrawn = 0;
  let strokesDrawn = 0;
  const exportedAnnotations: AnnotationRecord[] = [];

  // 1. Highlights, Underlines, Strikethroughs & Formula Boxes
  if (options.includeHighlights) {
    options.onProgress?.(30, 'Compositing highlights & markups…');
    for (const ann of active) {
      if (ann.payload.kind !== 'highlight') continue;
      const page = pages[ann.pageNumber - 1];
      if (!page) continue;

      const { width: pageW, height: pageH } = page.getSize();
      const markupStyle = ann.payload.style ?? 'highlight';
      const [r, g, b] = parseHexRgbTuple(ann.color);
      const fillColor = rgb(r, g, b);

      if (keepEditable) {
        // Standard PDF Text Markup Annotation (/Highlight, /Underline, /StrikeOut)
        // Visible in Chrome/Preview/Acrobat AND cleanly strippable on re-import!
        const quadPoints: number[] = [];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (const rect of ann.payload.rects) {
          const pt = normalizedRectToPdfPoints(rect, pageW, pageH);
          const x1 = pt.x;
          const x2 = pt.x + pt.width;
          const y1 = pt.y;
          const y2 = pt.y + pt.height;
          minX = Math.min(minX, x1);
          minY = Math.min(minY, y1);
          maxX = Math.max(maxX, x2);
          maxY = Math.max(maxY, y2);
          // PDF QuadPoints order: Top-Left, Top-Right, Bottom-Left, Bottom-Right
          quadPoints.push(x1, y2, x2, y2, x1, y1, x2, y1);
        }

        if (quadPoints.length > 0) {
          const subtype =
            markupStyle === 'underline'
              ? 'Underline'
              : markupStyle === 'strikethrough'
                ? 'StrikeOut'
                : 'Highlight';

          const annotDict = pdfDoc.context.obj({
            Type: 'Annot',
            Subtype: subtype,
            Rect: [minX, minY, maxX, maxY],
            QuadPoints: quadPoints,
            C: [r, g, b],
            CA: markupStyle === 'highlight' ? 0.38 : 0.95,
            F: 4, // Print + visible
            T: PDFString.of(LUMINA_ANNOT_AUTHOR),
          });
          if (ann.noteMarkdown?.trim()) {
            annotDict.set(
              PDFName.of('Contents'),
              PDFString.of(sanitizeWinAnsi(ann.noteMarkdown.trim())),
            );
          }

          const ref = pdfDoc.context.register(annotDict);
          appendPageAnnotation(pdfDoc, page, ref);
        }
      } else {
        // Permanent flattened burn-in mode
        for (const rect of ann.payload.rects) {
          const pt = normalizedRectToPdfPoints(rect, pageW, pageH);
          if (markupStyle === 'underline') {
            page.drawLine({
              start: { x: pt.x, y: pt.y + 1 },
              end: { x: pt.x + pt.width, y: pt.y + 1 },
              thickness: 1.5,
              color: fillColor,
              opacity: 0.92,
            });
          } else if (markupStyle === 'strikethrough') {
            const midY = pt.y + pt.height * 0.48;
            page.drawLine({
              start: { x: pt.x, y: midY },
              end: { x: pt.x + pt.width, y: midY },
              thickness: 1.5,
              color: fillColor,
              opacity: 0.92,
            });
          } else {
            page.drawRectangle({
              x: pt.x,
              y: pt.y,
              width: pt.width,
              height: pt.height,
              color: fillColor,
              opacity: 0.34,
              borderWidth: 0,
            });
          }
        }
      }

      highlightsDrawn += 1;
      exportedAnnotations.push(ann);
    }
  }

  // 2. Pasted Images
  if (options.includeImages) {
    options.onProgress?.(55, 'Embedding pasted images…');
    for (const ann of active) {
      if (ann.payload.kind !== 'image') continue;
      const page = pages[ann.pageNumber - 1];
      if (!page) continue;

      const blob = await resolveImage(ann);
      if (!blob) continue;

      const rawBytes = await readBlobAsUint8Array(blob);
      let embedded = null;
      let embedBytes = rawBytes;
      let embedExt = 'png';

      if (isPngBytes(rawBytes) || blob.type === 'image/png') {
        embedded = await pdfDoc.embedPng(rawBytes);
        embedExt = 'png';
      } else if (isJpegBytes(rawBytes) || blob.type === 'image/jpeg') {
        embedded = await pdfDoc.embedJpg(rawBytes);
        embedExt = 'jpg';
      } else {
        const pngBytes = await transcodeBlobToPngBytes(blob);
        if (pngBytes) {
          embedded = await pdfDoc.embedPng(pngBytes);
          embedBytes = pngBytes;
          embedExt = 'png';
        }
      }

      if (!embedded) continue;

      const { width: pageW, height: pageH } = page.getSize();
      const pt = normalizedRectToPdfPoints(ann.payload.rect, pageW, pageH);

      if (keepEditable) {
        // Standard PDF /Stamp annotation with Form XObject /AP stream (removable on re-import!)
        await embedded.embed();
        const opStr = `q ${pt.width.toFixed(2)} 0 0 ${pt.height.toFixed(2)} 0 0 cm /Im0 Do Q`;
        const formStream = pdfDoc.context.stream(opStr, {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, pt.width, pt.height],
          Resources: {
            XObject: {
              Im0: embedded.ref,
            },
          },
        });
        const formRef = pdfDoc.context.register(formStream);
        const stampRef = pdfDoc.context.register(
          pdfDoc.context.obj({
            Type: 'Annot',
            Subtype: 'Stamp',
            Rect: [pt.x, pt.y, pt.x + pt.width, pt.y + pt.height],
            AP: { N: formRef },
            F: 4,
            T: PDFString.of(LUMINA_ANNOT_AUTHOR),
          }),
        );
        appendPageAnnotation(pdfDoc, page, stampRef);

        // Attach image binary so re-uploading restores the live resizable image node
        await pdfDoc.attach(
          embedBytes,
          `lumina-img-${ann.id}.${embedExt}`,
          {
            mimeType: embedExt === 'jpg' ? 'image/jpeg' : 'image/png',
            description: 'Lumina pasted study image',
          },
        );
      } else {
        page.drawImage(embedded, {
          x: pt.x,
          y: pt.y,
          width: pt.width,
          height: pt.height,
        });
      }

      imagesDrawn += 1;
      exportedAnnotations.push(ann);
    }
  }

  // 3. Vector Freehand Ink Strokes
  if (options.includeInk) {
    options.onProgress?.(75, 'Rendering vector ink strokes…');
    for (const ann of active) {
      if (ann.payload.kind !== 'ink') continue;
      const page = pages[ann.pageNumber - 1];
      if (!page) continue;

      const { width: pageW, height: pageH } = page.getSize();
      const [r, g, b] = parseHexRgbTuple(ann.color);

      if (keepEditable) {
        const coords: number[] = [];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (const [nx, ny] of ann.payload.points) {
          const px = nx * pageW;
          const py = (1 - ny) * pageH;
          coords.push(px, py);
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        }

        if (coords.length >= 2) {
          const widthPts = Math.max(1.2, ann.payload.strokeWidth * pageW);
          const pad = widthPts * 2;
          const inkRef = pdfDoc.context.register(
            pdfDoc.context.obj({
              Type: 'Annot',
              Subtype: 'Ink',
              Rect: [minX - pad, minY - pad, maxX + pad, maxY + pad],
              InkList: [coords],
              C: [r, g, b],
              CA: ann.payload.opacity,
              BS: { W: widthPts, S: 'S' },
              F: 4,
              T: PDFString.of(LUMINA_ANNOT_AUTHOR),
            }),
          );
          appendPageAnnotation(pdfDoc, page, inkRef);
        }
      } else {
        const svgPath = buildPdfCompatibleInkPath({
          points: ann.payload.points,
          strokeWidthNorm: ann.payload.strokeWidth,
          pageWidth: pageW,
          pageHeight: pageH,
        });
        if (svgPath) {
          page.drawSvgPath(svgPath, {
            x: 0,
            y: pageH,
            color: rgb(r, g, b),
            opacity: ann.payload.opacity,
          });
        }
      }

      strokesDrawn += 1;
      exportedAnnotations.push(ann);
    }
  }

  // Also preserve standalone margin notes in the editable Lumina sidecar
  for (const ann of active) {
    if (ann.type === 'note') {
      exportedAnnotations.push(ann);
    }
  }

  // Embed Lumina Editable Sidecar Manifest inside the PDF
  if (keepEditable && exportedAnnotations.length > 0) {
    const manifest: LuminaSidecarManifest = {
      version: 1,
      documentTitle,
      originalPageCount,
      exportedAt: new Date().toISOString(),
      annotations: exportedAnnotations,
    };
    const encodedManifest = new TextEncoder().encode(JSON.stringify(manifest));
    const manifestBytes = new Uint8Array(encodedManifest.length);
    manifestBytes.set(encodedManifest);

    await pdfDoc.attach(manifestBytes, LUMINA_SIDECAR_FILENAME, {
      mimeType: 'application/json',
      description: 'Lumina editable annotations manifest',
    });
  }

  // 4. Optional Study Notes Appendix
  let notesExported = 0;
  if (options.includeNotesAppendix) {
    const noted = active
      .filter(
        (a) =>
          Boolean(a.noteMarkdown?.trim()) ||
          (a.type === 'highlight' && Boolean(a.quoteText?.trim())),
      )
      .sort((a, b) =>
        a.pageNumber !== b.pageNumber
          ? a.pageNumber - b.pageNumber
          : a.createdAt.localeCompare(b.createdAt),
      );

    if (noted.length > 0) {
      options.onProgress?.(88, 'Appending study notes summary…');
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const pageW = 612;
      const pageH = 792;
      const marginX = 52;

      let summaryPage = pdfDoc.addPage([pageW, pageH]);
      let cursorY = pageH - 56;

      summaryPage.drawText('LUMINA STUDY NOTES SUMMARY', {
        x: marginX,
        y: cursorY,
        size: 11,
        font: fontBold,
        color: rgb(0.35, 0.38, 0.45),
      });
      cursorY -= 22;

      summaryPage.drawText(sanitizeWinAnsi(documentTitle).slice(0, 72), {
        x: marginX,
        y: cursorY,
        size: 16,
        font: fontBold,
        color: rgb(0.08, 0.09, 0.12),
      });
      cursorY -= 28;

      const ensureSpace = (neededPts: number) => {
        if (cursorY - neededPts < 56) {
          summaryPage = pdfDoc.addPage([pageW, pageH]);
          cursorY = pageH - 56;
        }
      };

      for (const item of noted) {
        ensureSpace(48);

        summaryPage.drawText(
          `Page ${item.pageNumber} - ${item.type.toUpperCase()}`,
          {
            x: marginX,
            y: cursorY,
            size: 9.5,
            font: fontBold,
            color: rgb(0.25, 0.28, 0.35),
          },
        );
        cursorY -= 14;

        if (item.quoteText?.trim()) {
          const quoteLines = wrapNoteLines(`"${item.quoteText.trim()}"`, 82);
          for (const line of quoteLines) {
            ensureSpace(15);
            summaryPage.drawText(line, {
              x: marginX + 10,
              y: cursorY,
              size: 10,
              font: fontRegular,
              color: rgb(0.32, 0.34, 0.38),
            });
            cursorY -= 13;
          }
        }

        if (item.noteMarkdown?.trim()) {
          const noteLines = wrapNoteLines(item.noteMarkdown.trim(), 84);
          for (const line of noteLines) {
            ensureSpace(15);
            summaryPage.drawText(line, {
              x: marginX,
              y: cursorY,
              size: 10.5,
              font: fontRegular,
              color: rgb(0.1, 0.11, 0.14),
            });
            cursorY -= 14;
          }
        }

        cursorY -= 10;
        notesExported += 1;
      }
    }
  }

  options.onProgress?.(96, 'Finalizing PDF binary…');
  const exportedBytes = await pdfDoc.save();
  options.onProgress?.(100, 'Export complete');

  return {
    bytes: exportedBytes,
    stats: {
      highlightsDrawn,
      imagesDrawn,
      strokesDrawn,
      notesExported,
      totalPages: pdfDoc.getPageCount(),
    },
  };
}

export function triggerPdfBrowserDownload(
  bytes: Uint8Array,
  documentTitle: string,
): void {
  const safeBase =
    documentTitle
      .replace(/[^a-zA-Z0-9-_ ]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .toLowerCase() || 'lumina-study';

  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeBase}-annotated.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}