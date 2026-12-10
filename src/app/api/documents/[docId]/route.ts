import { NextResponse } from 'next/server';
import { deleteR2Prefix } from '@/lib/r2/presign';
import { isR2Configured, isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPABASE_BUCKET = 'lumina-pdfs';

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ docId: string }> },
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Cloud sync is not configured on this instance.' },
      { status: 503 },
    );
  }

  const { docId } = await context.params;
  if (!UUID_REGEX.test(docId)) {
    return NextResponse.json(
      { error: 'Valid UUID docId is required.' },
      { status: 400 },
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

  // Verify ownership under RLS before touching any storage objects
  const { data: doc } = await supabase
    .from('documents')
    .select('id, user_id')
    .eq('id', docId)
    .maybeSingle();

  if (!doc) {
    // Already deleted remotely — treat as idempotent success
    return NextResponse.json({ ok: true, deletedObjects: 0 });
  }

  if (doc.user_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  const folderPrefix = `${user.id}/${docId}/`;
  let deletedObjects = 0;

  try {
    if (isR2Configured()) {
      deletedObjects = await deleteR2Prefix(folderPrefix);
    } else {
      // Supabase Storage cleanup (root folder + images/ subfolder)
      const [rootList, imgList] = await Promise.all([
        supabase.storage.from(SUPABASE_BUCKET).list(`${user.id}/${docId}`),
        supabase.storage
          .from(SUPABASE_BUCKET)
          .list(`${user.id}/${docId}/images`),
      ]);

      const paths: string[] = [];
      for (const item of rootList.data ?? []) {
        if (item.name && item.id) {
          paths.push(`${user.id}/${docId}/${item.name}`);
        }
      }
      for (const item of imgList.data ?? []) {
        if (item.name && item.id) {
          paths.push(`${user.id}/${docId}/images/${item.name}`);
        }
      }

      if (paths.length > 0) {
        await supabase.storage.from(SUPABASE_BUCKET).remove(paths);
        deletedObjects = paths.length;
      }
    }
  } catch (err) {
    console.error('[DELETE /api/documents] Storage purge warning:', err);
  }

  const { error: deleteError } = await supabase
    .from('documents')
    .delete()
    .eq('id', docId)
    .eq('user_id', user.id);

  if (deleteError) {
    return NextResponse.json(
      { error: 'Failed to delete document record.' },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, deletedObjects });
}