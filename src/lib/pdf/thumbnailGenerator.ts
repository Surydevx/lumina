import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { createPdfLoadingTask } from '@/lib/pdf/pdfWorker';

const THUMB_TARGET_WIDTH = 400;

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

/**
 * Inspects a PDF binary client-side via PDF.js to obtain its exact page count
 * and render a crisp 400px-wide WebP thumbnail of page 1.
 */
export async function generatePdfPage1Thumbnail(pdfBytes: Uint8Array): Promise<{
  pageCount: number;
  thumbnailBlob: Blob | null;
}> {
  const loadingTask = await createPdfLoadingTask({
    type: 'bytes',
    data: pdfBytes,
  });

  let pdfDoc: PDFDocumentProxy | null = null;
  const canvas = document.createElement('canvas');

  try {
    pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    const firstPage = await pdfDoc.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    const scale = THUMB_TARGET_WIDTH / Math.max(1, baseViewport.width);
    const viewport = firstPage.getViewport({ scale });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.min(720, Math.floor(viewport.height)));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      return { pageCount, thumbnailBlob: null };
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await firstPage.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    const thumbnailBlob = await canvasToWebpBlob(canvas);
    return { pageCount, thumbnailBlob };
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
