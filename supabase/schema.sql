-- ============================================================================
-- Lumina Database Schema (Supabase Postgres + RLS + Realtime)
-- Hard Invariants:
--   1. Original PDFs live immutably in Cloudflare R2 (referenced via r2_key).
--   2. Every annotation has its own immutable UUID; never merged or unioned.
--   3. All coordinates stored normalized in [0.0, 1.0] inside payload JSONB.
--   4. Zero-Trust RLS strictly enforces auth.uid() = user_id + parent ownership.
-- ============================================================================

create extension if not exists "pgcrypto";
create extension if not exists "pg_trgm";

-- Shared updated_at trigger
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. documents
-- ----------------------------------------------------------------------------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  file_name text not null,
  file_size bigint not null check (file_size >= 0),
  page_count integer not null default 0 check (page_count >= 0),
  r2_key text not null,
  thumbnail_r2_key text,
  tags text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_documents_user_updated
  on public.documents (user_id, updated_at desc);

create index if not exists idx_documents_tags_gin
  on public.documents using gin (tags);

drop trigger if exists trg_documents_updated_at on public.documents;
create trigger trg_documents_updated_at
  before update on public.documents
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 2. annotations
-- ----------------------------------------------------------------------------
create table if not exists public.annotations (
  id uuid primary key,
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  type text not null check (type in ('highlight', 'image', 'ink', 'note')),
  color text,
  quote_text text,
  note_markdown text,
  payload jsonb not null,
  deleted_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_annotations_doc_page_active
  on public.annotations (document_id, page_number)
  where deleted_at is null;

create index if not exists idx_annotations_user_updated
  on public.annotations (user_id, updated_at desc);

create index if not exists idx_annotations_quote_trgm
  on public.annotations using gin (quote_text gin_trgm_ops);

drop trigger if exists trg_annotations_updated_at on public.annotations;
create trigger trg_annotations_updated_at
  before update on public.annotations
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 3. reading_state
-- ----------------------------------------------------------------------------
create table if not exists public.reading_state (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  current_page integer not null default 1 check (current_page >= 1),
  scroll_ratio double precision not null default 0 check (scroll_ratio >= 0 and scroll_ratio <= 1),
  zoom_level double precision not null default 1.0 check (zoom_level >= 0.25 and zoom_level <= 5.0),
  theme_mode text not null default 'dark' check (theme_mode in ('dark', 'light', 'sepia')),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_reading_state_user_doc unique (user_id, document_id)
);

create index if not exists idx_reading_state_user_doc
  on public.reading_state (user_id, document_id);

drop trigger if exists trg_reading_state_updated_at on public.reading_state;
create trigger trg_reading_state_updated_at
  before update on public.reading_state
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Row-Level Security (Zero-Trust)
-- ----------------------------------------------------------------------------
alter table public.documents enable row level security;
alter table public.annotations enable row level security;
alter table public.reading_state enable row level security;

-- documents policies
drop policy if exists "documents_select_own" on public.documents;
create policy "documents_select_own"
  on public.documents for select
  using (auth.uid() = user_id);

drop policy if exists "documents_insert_own" on public.documents;
create policy "documents_insert_own"
  on public.documents for insert
  with check (auth.uid() = user_id);

drop policy if exists "documents_update_own" on public.documents;
create policy "documents_update_own"
  on public.documents for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "documents_delete_own" on public.documents;
create policy "documents_delete_own"
  on public.documents for delete
  using (auth.uid() = user_id);

-- annotations policies (enforces user_id AND parent document ownership)
drop policy if exists "annotations_select_own" on public.annotations;
create policy "annotations_select_own"
  on public.annotations for select
  using (auth.uid() = user_id);

drop policy if exists "annotations_insert_own" on public.annotations;
create policy "annotations_insert_own"
  on public.annotations for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = auth.uid()
    )
  );

drop policy if exists "annotations_update_own" on public.annotations;
create policy "annotations_update_own"
  on public.annotations for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = auth.uid()
    )
  );

drop policy if exists "annotations_delete_own" on public.annotations;
create policy "annotations_delete_own"
  on public.annotations for delete
  using (auth.uid() = user_id);

-- reading_state policies (enforces user_id AND parent document ownership)
drop policy if exists "reading_state_select_own" on public.reading_state;
create policy "reading_state_select_own"
  on public.reading_state for select
  using (auth.uid() = user_id);

drop policy if exists "reading_state_insert_own" on public.reading_state;
create policy "reading_state_insert_own"
  on public.reading_state for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = auth.uid()
    )
  );

drop policy if exists "reading_state_update_own" on public.reading_state;
create policy "reading_state_update_own"
  on public.reading_state for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = auth.uid()
    )
  );

drop policy if exists "reading_state_delete_own" on public.reading_state;
create policy "reading_state_delete_own"
  on public.reading_state for delete
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 5. Enable Supabase Realtime Publication (Idempotent)
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'documents'
  ) then
    alter publication supabase_realtime add table public.documents;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'annotations'
  ) then
    alter publication supabase_realtime add table public.annotations;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reading_state'
  ) then
    alter publication supabase_realtime add table public.reading_state;
  end if;
end;
$$;
