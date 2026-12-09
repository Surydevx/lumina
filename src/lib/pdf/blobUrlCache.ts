import { getLuminaDb } from '@/lib/db/dexie';

const urlCache = new Map<string, string>();
const inFlightRemoteFetches = new Map<string, Promise<string | null>>();

export function registerOptimisticBlobUrl(blobKey: string, blob: Blob): string {
  const existing = urlCache.get(blobKey);
  if (existing) {
    return existing;
  }
  const objectUrl = URL.createObjectURL(blob);
  urlCache.set(blobKey, objectUrl);
  return objectUrl;
}

/**
 * Resolves a blob URL from memory -> IndexedDB -> optional presigned R2 GET
 * fallback (caching the downloaded blob locally for offline reads).
 */
export async function resolveBlobUrl(
  blobKey: string,
  remoteFallback?: {
    documentId: string;
    r2Key: string | null;
    kind: 'thumbnail' | 'image';
  },
): Promise<string | null> {
  const cached = urlCache.get(blobKey);
  if (cached) return cached;

  const db = getLuminaDb();
  const record = await db.localBlobs.get(blobKey);
  if (record) {
    const objectUrl = URL.createObjectURL(record.blob);
    urlCache.set(blobKey, objectUrl);
    return objectUrl;
  }

  if (!remoteFallback?.r2Key) {
    return null;
  }

  const inflight = inFlightRemoteFetches.get(blobKey);
  if (inflight) {
    return inflight;
  }

  const fetchPromise = (async () => {
    try {
      const presignRes = await fetch('/api/storage/presign-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: remoteFallback.documentId,
          key: remoteFallback.r2Key,
        }),
      });
      if (!presignRes.ok) return null;

      const { url } = (await presignRes.json()) as { url?: string };
      if (!url) return null;

      const blobRes = await fetch(url);
      if (!blobRes.ok) return null;

      const blob = await blobRes.blob();
      await db.localBlobs.put({
        key: blobKey,
        documentId: remoteFallback.documentId,
        kind: remoteFallback.kind,
        mimeType: blob.type || 'image/webp',
        blob,
        uploadedToR2: true,
        r2Key: remoteFallback.r2Key,
        createdAt: new Date().toISOString(),
      });

      return registerOptimisticBlobUrl(blobKey, blob);
    } catch {
      return null;
    } finally {
      inFlightRemoteFetches.delete(blobKey);
    }
  })();

  inFlightRemoteFetches.set(blobKey, fetchPromise);
  return fetchPromise;
}

export function revokeBlobUrl(blobKey: string): void {
  const existing = urlCache.get(blobKey);
  if (existing) {
    URL.revokeObjectURL(existing);
    urlCache.delete(blobKey);
  }
}
