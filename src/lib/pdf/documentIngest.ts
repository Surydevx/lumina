import { getLuminaDb } from '@/lib/db/dexie';
import { scheduleSyncFlush } from '@/lib/db/syncEngine';
import { registerOptimisticBlobUrl } from '@/lib/pdf/blobUrlCache';
import { stripLuminaAnnotationsFromPdf } from '@/lib/pdf/exportAnnotatedPdf';
import { generatePdfPage1Thumbnail } from '@/lib/pdf/thumbnailGenerator';
import type {
  AnnotationRecord,
  DocumentRecord,
  ReadingStateRecord,
} from '@/types/domain';

const inFlightDemoThumbnails = new Set<string>();

function cleanTitleFromFilename(fileName: string): string {
  return (
    fileName
      .replace(/\.pdf$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled Study PDF'
  );
}

/**
 * Ingests a user-selected or dropped PDF file locally first (0ms library appearance),
 * generates a page-1 WebP thumbnail, persists to Dexie, and queues background R2 + Supabase sync.
 */
export async function ingestUploadedPdfFile(params: {
  file: File;
  userId: string;
  tags?: string[];
}): Promise<DocumentRecord> {
  const { file, userId, tags = [] } = params;

  const isPdf =
    file.type === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    throw new Error(`"${file.name}" is not a PDF document.`);
  }

  const buffer = await file.arrayBuffer();
  let pdfBytes: Uint8Array = new Uint8Array(buffer);
  const {
    pageCount: rawPageCount,
    thumbnailBlob,
    luminaManifest,
    embeddedImageBlobs,
  } = await generatePdfPage1Thumbnail(pdfBytes);

  // If this PDF was exported by Lumina, strip Lumina's static PDF /Annots & appendix
  // so restored native annotations are 100% editable, recolorable, and deletable!
  let pageCount = rawPageCount;
  if (luminaManifest) {
    pdfBytes = await stripLuminaAnnotationsFromPdf(
      pdfBytes,
      luminaManifest.originalPageCount,
    );
    pageCount = luminaManifest.originalPageCount || rawPageCount;
  }

  const documentId = crypto.randomUUID();
  const now = new Date().toISOString();
  const pdfBlobKey = `blob:pdf:${documentId}`;
  const thumbBlobKey = thumbnailBlob ? `blob:thumb:${documentId}` : null;
  const r2Key = `${userId}/${documentId}/source.pdf`;
  const thumbnailR2Key = thumbnailBlob
    ? `${userId}/${documentId}/thumb.webp`
    : null;

  if (thumbnailBlob && thumbBlobKey) {
    registerOptimisticBlobUrl(thumbBlobKey, thumbnailBlob);
  }

  const docRecord: DocumentRecord = {
    id: documentId,
    userId,
    title: cleanTitleFromFilename(file.name),
    fileName: file.name,
    fileSize: pdfBytes.byteLength,
    pageCount,
    r2Key,
    thumbnailR2Key,
    localPdfBlobKey: pdfBlobKey,
    localThumbnailBlobKey: thumbBlobKey,
    tags,
    createdAt: now,
    updatedAt: now,
  };

  const initialReadingState: ReadingStateRecord = {
    id: crypto.randomUUID(),
    documentId,
    userId,
    currentPage: 1,
    scrollRatio: 0,
    zoomLevel: 1.0,
    themeMode: 'dark',
    updatedAt: now,
  };

  const db = getLuminaDb();
  await db.transaction(
    'rw',
    [
      db.documents,
      db.readingStates,
      db.annotations,
      db.localBlobs,
      db.syncQueue,
    ],
    async () => {
      await db.localBlobs.put({
        key: pdfBlobKey,
        documentId,
        kind: 'pdf',
        mimeType: 'application/pdf',
        blob: new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
        uploadedToR2: false,
        r2Key,
        createdAt: now,
      });

      if (thumbnailBlob && thumbBlobKey && thumbnailR2Key) {
        await db.localBlobs.put({
          key: thumbBlobKey,
          documentId,
          kind: 'thumbnail',
          mimeType: thumbnailBlob.type || 'image/webp',
          blob: thumbnailBlob,
          uploadedToR2: false,
          r2Key: thumbnailR2Key,
          createdAt: now,
        });
      }

      await db.documents.put(docRecord);
      await db.readingStates.put(initialReadingState);

      if (luminaManifest && luminaManifest.annotations.length > 0) {
        const restoredAnnotations: AnnotationRecord[] = [];
        for (const orig of luminaManifest.annotations) {
          const newAnnId = crypto.randomUUID();
          let nextPayload = orig.payload;

          if (orig.payload.kind === 'image') {
            const imgBlob = embeddedImageBlobs[orig.id];
            if (imgBlob) {
              const newBlobKey = `blob:image:${newAnnId}`;
              const newR2Key = `${userId}/${documentId}/images/${newAnnId}.webp`;
              registerOptimisticBlobUrl(newBlobKey, imgBlob);
              await db.localBlobs.put({
                key: newBlobKey,
                documentId,
                kind: 'image',
                mimeType: imgBlob.type || 'image/png',
                blob: imgBlob,
                uploadedToR2: false,
                r2Key: newR2Key,
                createdAt: now,
              });
              await db.syncQueue.add({
                entityType: 'blob',
                entityId: newBlobKey,
                documentId,
                operation: 'upload_blob',
                payload: {
                  localBlobKey: newBlobKey,
                  r2Key: newR2Key,
                  kind: 'image',
                  mimeType: imgBlob.type || 'image/png',
                  assetId: newAnnId,
                },
                retryCount: 0,
                createdAt: now,
              });
              nextPayload = {
                ...orig.payload,
                localBlobKey: newBlobKey,
                r2Key: newR2Key,
              };
            }
          }

          const restored: AnnotationRecord = {
            ...orig,
            id: newAnnId,
            documentId,
            userId,
            payload: nextPayload,
            deletedAt: null,
            updatedAt: now,
          };
          restoredAnnotations.push(restored);
        }

        await db.annotations.bulkPut(restoredAnnotations);
        await db.syncQueue.bulkAdd(
          restoredAnnotations.map((rec) => ({
            entityType: 'annotation' as const,
            entityId: rec.id,
            documentId,
            operation: 'upsert' as const,
            payload: rec as unknown as Record<string, unknown>,
            retryCount: 0,
            createdAt: now,
          })),
        );
      }

      await db.syncQueue.add({
        entityType: 'blob',
        entityId: pdfBlobKey,
        documentId,
        operation: 'upload_blob',
        payload: {
          localBlobKey: pdfBlobKey,
          r2Key,
          kind: 'pdf',
          mimeType: 'application/pdf',
        },
        retryCount: 0,
        createdAt: now,
      });

      if (thumbBlobKey && thumbnailR2Key) {
        await db.syncQueue.add({
          entityType: 'blob',
          entityId: thumbBlobKey,
          documentId,
          operation: 'upload_blob',
          payload: {
            localBlobKey: thumbBlobKey,
            r2Key: thumbnailR2Key,
            kind: 'thumbnail',
            mimeType: thumbnailBlob?.type || 'image/webp',
          },
          retryCount: 0,
          createdAt: now,
        });
      }

      await db.syncQueue.add({
        entityType: 'document',
        entityId: documentId,
        documentId,
        operation: 'upsert',
        payload: docRecord as unknown as Record<string, unknown>,
        retryCount: 0,
        createdAt: now,
      });

      await db.syncQueue.add({
        entityType: 'reading_state',
        entityId: initialReadingState.id,
        documentId,
        operation: 'upsert',
        payload: initialReadingState as unknown as Record<string, unknown>,
        retryCount: 0,
        createdAt: now,
      });
    },
  );

  scheduleSyncFlush();
  return docRecord;
}

/**
 * Lazily generates and caches a page-1 WebP thumbnail for seeded/imported
 * local PDFs that do not have a thumbnail blob yet.
 */
export async function ensureLocalThumbnailGenerated(
  doc: DocumentRecord,
): Promise<string | null> {
  if (doc.localThumbnailBlobKey || !doc.localPdfBlobKey) {
    return doc.localThumbnailBlobKey;
  }
  if (inFlightDemoThumbnails.has(doc.id)) {
    return null;
  }

  inFlightDemoThumbnails.add(doc.id);
  try {
    const db = getLuminaDb();
    const pdfBlobRec = await db.localBlobs.get(doc.localPdfBlobKey);
    if (!pdfBlobRec) return null;

    const bytes = new Uint8Array(await pdfBlobRec.blob.arrayBuffer());
    const { thumbnailBlob } = await generatePdfPage1Thumbnail(bytes);
    if (!thumbnailBlob) return null;

    const thumbKey = `blob:thumb:${doc.id}`;
    registerOptimisticBlobUrl(thumbKey, thumbnailBlob);

    await db.transaction('rw', db.localBlobs, db.documents, async () => {
      await db.localBlobs.put({
        key: thumbKey,
        documentId: doc.id,
        kind: 'thumbnail',
        mimeType: thumbnailBlob.type || 'image/webp',
        blob: thumbnailBlob,
        uploadedToR2: false,
        r2Key: doc.thumbnailR2Key,
        createdAt: new Date().toISOString(),
      });
      await db.documents.update(doc.id, {
        localThumbnailBlobKey: thumbKey,
      });
    });

    return thumbKey;
  } catch {
    return null;
  } finally {
    inFlightDemoThumbnails.delete(doc.id);
  }
}