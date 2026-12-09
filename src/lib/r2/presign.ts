import 'server-only';

import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2BucketName, getR2Client } from './client';

export type R2AssetKind = 'pdf' | 'thumbnail' | 'image';

const ALLOWED_MIME_TYPES: Record<R2AssetKind, readonly string[]> = {
  pdf: ['application/pdf'],
  thumbnail: ['image/webp'],
  image: ['image/webp'],
};

const MAX_BYTES_BY_KIND: Record<R2AssetKind, number> = {
  pdf: 250 * 1024 * 1024, // 250 MB
  thumbnail: 2 * 1024 * 1024, // 2 MB
  image: 15 * 1024 * 1024, // 15 MB
};

export function validateUploadRequest(params: {
  kind: R2AssetKind;
  contentType: string;
  contentLength: number;
}): { ok: true } | { ok: false; error: string } {
  const allowedMimes = ALLOWED_MIME_TYPES[params.kind];
  if (!allowedMimes.includes(params.contentType)) {
    return {
      ok: false,
      error: `Invalid Content-Type "${params.contentType}" for asset kind "${params.kind}".`,
    };
  }

  const maxBytes = MAX_BYTES_BY_KIND[params.kind];
  if (params.contentLength <= 0 || params.contentLength > maxBytes) {
    return {
      ok: false,
      error: `File size exceeds allowed range (1..${maxBytes} bytes).`,
    };
  }

  return { ok: true };
}

export function buildUserScopedR2Key(params: {
  userId: string;
  documentId: string;
  kind: R2AssetKind;
  assetId?: string;
}): string {
  const { userId, documentId, kind, assetId } = params;
  if (kind === 'pdf') {
    return `${userId}/${documentId}/source.pdf`;
  }
  if (kind === 'thumbnail') {
    return `${userId}/${documentId}/thumb.webp`;
  }
  const safeAssetId = assetId ?? crypto.randomUUID();
  return `${userId}/${documentId}/images/${safeAssetId}.webp`;
}

export async function createPresignedUploadUrl(params: {
  key: string;
  contentType: string;
  contentLength: number;
  expiresInSeconds?: number;
}): Promise<string> {
  const client = getR2Client();
  const command = new PutObjectCommand({
    Bucket: getR2BucketName(),
    Key: params.key,
    ContentType: params.contentType,
    ContentLength: params.contentLength,
  });

  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 300,
  });
}

export async function createPresignedReadUrl(params: {
  key: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const client = getR2Client();
  const command = new GetObjectCommand({
    Bucket: getR2BucketName(),
    Key: params.key,
  });

  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 900,
  });
}
