import { NextResponse } from 'next/server';
import {
  buildUserScopedR2Key,
  createPresignedUploadUrl,
  validateUploadRequest,
  type R2AssetKind,
} from '@/lib/r2/presign';
import { isR2Configured, isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_KINDS: readonly R2AssetKind[] = ['pdf', 'thumbnail', 'image'];

interface PresignUploadBody {
  documentId?: unknown;
  kind?: unknown;
  contentType?: unknown;
  contentLength?: unknown;
  assetId?: unknown;
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured() || !isR2Configured()) {
    return NextResponse.json(
      { error: 'Cloud storage is not configured on this instance.' },
      { status: 503 },
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: 'Supabase client unavailable.' },
      { status: 503 },
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  let body: PresignUploadBody;
  try {
    body = (await request.json()) as PresignUploadBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const documentId =
    typeof body.documentId === 'string' ? body.documentId.trim() : '';
  const kind =
    typeof body.kind === 'string' &&
    VALID_KINDS.includes(body.kind as R2AssetKind)
      ? (body.kind as R2AssetKind)
      : null;
  const contentType =
    typeof body.contentType === 'string' ? body.contentType.trim() : '';
  const contentLength =
    typeof body.contentLength === 'number' ? body.contentLength : -1;
  const assetId =
    typeof body.assetId === 'string' && body.assetId.trim().length > 0
      ? body.assetId.trim()
      : undefined;

  if (!UUID_REGEX.test(documentId) || !kind) {
    return NextResponse.json(
      { error: 'Valid UUID documentId and asset kind are required.' },
      { status: 400 },
    );
  }

  if (assetId && !UUID_REGEX.test(assetId)) {
    return NextResponse.json(
      { error: 'assetId must be a valid UUID.' },
      { status: 400 },
    );
  }

  const validation = validateUploadRequest({
    kind,
    contentType,
    contentLength,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  // For image overlays on an already-created document, verify document ownership via RLS
  if (kind === 'image') {
    const { data: existingDoc } = await supabase
      .from('documents')
      .select('id')
      .eq('id', documentId)
      .maybeSingle();

    if (!existingDoc) {
      return NextResponse.json(
        { error: 'Document not found or access denied.' },
        { status: 403 },
      );
    }
  }

  // Key is strictly derived server-side from verified auth.uid()
  const key = buildUserScopedR2Key({
    userId: user.id,
    documentId,
    kind,
    assetId,
  });

  try {
    const url = await createPresignedUploadUrl({
      key,
      contentType,
      contentLength,
      expiresInSeconds: 300,
    });

    return NextResponse.json({
      url,
      key,
      expiresIn: 300,
    });
  } catch (err) {
    console.error('[presign-upload] R2 error:', err);
    return NextResponse.json(
      { error: 'Failed to generate presigned upload URL.' },
      { status: 500 },
    );
  }
}
