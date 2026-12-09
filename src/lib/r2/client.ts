import 'server-only';

import { S3Client } from '@aws-sdk/client-s3';
import { isR2Configured } from '@/lib/supabase/config';

let r2Client: S3Client | null = null;

export function getR2BucketName(): string {
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  if (!bucket) {
    throw new Error('R2_BUCKET_NAME is not configured.');
  }
  return bucket;
}

export function getR2Client(): S3Client {
  if (!isR2Configured()) {
    throw new Error('Cloudflare R2 credentials are not configured.');
  }

  if (!r2Client) {
    r2Client = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID!.trim()}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!.trim(),
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!.trim(),
      },
    });
  }

  return r2Client;
}
