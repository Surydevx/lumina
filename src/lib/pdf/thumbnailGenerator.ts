import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import {
  LUMINA_SIDECAR_FILENAME,
  type LuminaSidecarManifest,
} from '@/lib/pdf/exportAnnotatedPdf';
import { createPdfLoadingTask } from '@/lib/pdf/pdfWorker';

const THUMB_TARGET_WIDTH = 400;

interface RawPdfAttachment {
  filename: string;
  content: Uint8Array;
}

export interface PdfInspectionResult {
  pageCount: number;
  thumbnailBlob: Blob | null;
  luminaManifest: LuminaSidecarManifest | null;
  embeddedImageBlobs: Record<string, Blob>;
}

function canvasToWebpBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob) {
          resolve(webpBlob);
          return;
        }
        canvas.toBlob((pngBlob) => resolve(pngBlob), 'image/png');
      },
      'image/webp',
      0.82,
    );
  });
}

export async function generatePdfPage1Thumbnail(
  pdfBytes: Uint8Array,
): Promise<PdfInspectionResult> {
  const loadingTask = await createPdfLoadingTask({
    type: 'bytes',
    data: pdfBytes,
  });

  let pdfDoc: PDFDocumentProxy | null = null;
  const canvas = document.createElement('canvas');

  try {
    pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    // Extract embedded Lumina editable manifest & pasted image blobs if present
    let luminaManifest: LuminaSidecarManifest | null = null;
    const embeddedImageBlobs: Record<string, Blob> = {};

    try {
      const attachments = (await pdfDoc.getAttachments()) as Record<
        string,
        RawPdfAttachment
      > | null;

      if (attachments) {
        const sidecar = attachments[LUMINA_SIDECAR_FILENAME];
        if (sidecar?.content) {
          const decoded = new TextDecoder().decode(sidecar.content);
          const parsed = JSON.parse(decoded) as LuminaSidecarManifest;
          if (parsed?.version === 1 && Array.isArray(parsed.annotations)) {
            luminaManifest = parsed;
          }
        }

        for (const [key, att] of Object.entries(attachments)) {
          const match = /^lumina-img-(.+)\.(png|jpg|webp)$/i.exec(key);
          if (match && att?.content) {
            const annId = match[1];
            const ext = match[2].toLowerCase();
            const mime =
              ext === 'jpg'
                ? 'image/jpeg'
                : ext === 'webp'
                  ? 'image/webp'
                  : 'image/png';
            embeddedImageBlobs[annId] = new Blob(
              [new Uint8Array(att.content)],
              { type: mime },
            );
          }
        }
      }
    } catch {
      // Ignore attachment errors on non-Lumina PDFs
    }

    const firstPage = await pdfDoc.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    const scale = THUMB_TARGET_WIDTH / Math.max(1, baseViewport.width);
    const viewport = firstPage.getViewport({ scale });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.min(720, Math.floor(viewport.height)));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      return { pageCount, thumbnailBlob: null, luminaManifest, embeddedImageBlobs };
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await firstPage.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    const thumbnailBlob = await canvasToWebpBlob(canvas);
    return { pageCount, thumbnailBlob, luminaManifest, embeddedImageBlobs };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (pdfDoc) {
      await pdfDoc.destroy();
    } else {
      await loadingTask.destroy();
    }
  }
}