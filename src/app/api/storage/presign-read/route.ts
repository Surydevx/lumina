import { NextResponse } from 'next/server';
import { createPresignedReadUrl } from '@/lib/r2/presign';
import { isR2Configured, isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PresignReadBody {
  documentId?: unknown;
  key?: unknown;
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

  let body: PresignReadBody;
  try {
    body = (await request.json()) as PresignReadBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const documentId =
    typeof body.documentId === 'string' ? body.documentId.trim() : '';
  const requestedKey =
    typeof body.key === 'string' && body.key.trim().length > 0
      ? body.key.trim()
      : null;

  if (!UUID_REGEX.test(documentId)) {
    return NextResponse.json(
      { error: 'Valid UUID documentId is required.' },
      { status: 400 },
    );
  }

  // Verify document ownership strictly under user's RLS session
  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id, user_id, r2_key, thumbnail_r2_key')
    .eq('id', documentId)
    .maybeSingle();

  if (docError || !doc || doc.user_id !== user.id) {
    return NextResponse.json(
      { error: 'Document not found or access denied.' },
      { status: 403 },
    );
  }

  const targetKey = requestedKey ?? (doc.r2_key as string);

  // Zero-trust key boundary check (prevents path traversal or cross-user reads)
  const imagePrefix = `${user.id}/${documentId}/images/`;
  const isAllowedKey =
    !targetKey.includes('..') &&
    !targetKey.startsWith('/') &&
    (targetKey === doc.r2_key ||
      (doc.thumbnail_r2_key && targetKey === doc.thumbnail_r2_key) ||
      targetKey.startsWith(imagePrefix));

  if (!isAllowedKey) {
    return NextResponse.json(
      { error: 'Requested storage key is outside authorized scope.' },
      { status: 403 },
    );
  }

  try {
    const url = await createPresignedReadUrl({
      key: targetKey,
      expiresInSeconds: 900,
    });

    return NextResponse.json({
      url,
      key: targetKey,
      expiresIn: 900,
    });
  } catch (err) {
    console.error('[presign-read] R2 error:', err);
    return NextResponse.json(
      { error: 'Failed to generate presigned read URL.' },
      { status: 500 },
    );
  }
}
