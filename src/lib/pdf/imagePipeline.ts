import imageCompression from 'browser-image-compression';
import { getLuminaDb } from '@/lib/db/dexie';
import { registerOptimisticBlobUrl } from '@/lib/pdf/blobUrlCache';
import { computeInitialImageRect } from '@/lib/pdf/imageGeometry';
import type { ImagePayload, NormalizedPoint } from '@/types/domain';

async function readImageDimensions(
  blob: Blob,
): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const dims = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (dims.width > 0 && dims.height > 0) return dims;
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const dims = {
        width: img.naturalWidth || 800,
        height: img.naturalHeight || 600,
      };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 800, height: 600 });
    };
    img.src = url;
  });
}

async function compressToWebp(file: File): Promise<Blob> {
  try {
    const compressed = await imageCompression(file, {
      maxSizeMB: 0.75,
      maxWidthOrHeight: 1600,
      useWebWorker: true,
      fileType: 'image/webp',
      initialQuality: 0.82,
    });
    return compressed;
  } catch {
    // Graceful fallback if web worker or WebP encoder is unavailable
    return file;
  }
}

/**
 * Compresses an uploaded/pasted/dropped image client-side to WebP, registers
 * an instant optimistic object URL, persists to Dexie `localBlobs`, queues
 * background R2 upload, and returns the normalized ImagePayload.
 */
export async function ingestStudyImage(params: {
  file: File;
  documentId: string;
  userId: string;
  pageAspectRatio: number;
  centerPoint?: NormalizedPoint;
}): Promise<{ payload: ImagePayload; objectUrl: string }> {
  const { file, documentId, userId, pageAspectRatio, centerPoint } = params;

  const webpBlob = await compressToWebp(file);
  const { width, height } = await readImageDimensions(webpBlob);
  const aspectRatio = width / Math.max(1, height);

  const assetId = crypto.randomUUID();
  const localBlobKey = `blob:image:${assetId}`;
  const r2Key = `${userId}/${documentId}/images/${assetId}.webp`;
  const now = new Date().toISOString();

  // Instant optimistic blob URL for 0ms visual feedback
  const objectUrl = registerOptimisticBlobUrl(localBlobKey, webpBlob);

  const db = getLuminaDb();
  await db.transaction('rw', db.localBlobs, db.syncQueue, async () => {
    await db.localBlobs.put({
      key: localBlobKey,
      documentId,
      kind: 'image',
      mimeType: webpBlob.type || 'image/webp',
      blob: webpBlob,
      uploadedToR2: false,
      r2Key,
      createdAt: now,
    });

    await db.syncQueue.add({
      entityType: 'blob',
      entityId: localBlobKey,
      documentId,
      operation: 'upload_blob',
      payload: {
        localBlobKey,
        r2Key,
        kind: 'image',
        mimeType: webpBlob.type || 'image/webp',
        assetId,
      },
      retryCount: 0,
      createdAt: now,
    });
  });

  const rect = computeInitialImageRect({
    imageAspectRatio: aspectRatio,
    pageAspectRatio,
    centerPoint,
  });

  const payload: ImagePayload = {
    kind: 'image',
    rect,
    aspectRatio,
    r2Key,
    localBlobKey,
    alt: file.name || 'Pasted study diagram',
  };

  return { payload, objectUrl };
}
