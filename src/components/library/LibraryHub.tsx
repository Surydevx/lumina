'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Cloud,
  Database,
  LayoutGrid,
  List,
  Loader2,
  LogIn,
  LogOut,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CommandPalette } from '@/components/library/CommandPalette';
import { DocumentCard } from '@/components/library/DocumentCard';
import { DocumentListRow } from '@/components/library/DocumentListRow';
import {
  flushSyncQueueNow,
  pullLibraryFromCloud,
} from '@/lib/db/syncEngine';
import { ensureDemoSeeded } from '@/lib/pdf/demoPdfGenerator';
import {
  ensureLocalThumbnailGenerated,
  ingestUploadedPdfFile,
} from '@/lib/pdf/documentIngest';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { getAppMode } from '@/lib/supabase/config';
import { cn } from '@/lib/utils';
import { useLibraryStore } from '@/store/useLibraryStore';
import { LOCAL_DEMO_USER_ID, type DocumentRecord } from '@/types/domain';

export function LibraryHub() {
  const mode = getAppMode();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [draggingPdf, setDraggingPdf] = useState(false);
  const [authUser, setAuthUser] = useState<{
    id: string;
    email: string | null;
  } | null>(null);

  const {
    documents,
    readingStatesByDocId,
    viewMode,
    selectedTag,
    isHydrated,
    hydrateLibrary,
    setViewMode,
    setSelectedTag,
    upsertDocument,
    updateDocumentTags,
    setLocalThumbnailKey,
    removeDocument,
  } = useLibraryStore();

  // Boot local IndexedDB + Demo Seeder or Cloud Auth Sync
  useEffect(() => {
    let active = true;

    async function boot() {
      if (mode === 'local-demo') {
        await ensureDemoSeeded();
        await hydrateLibrary();
        return;
      }

      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (active && user) {
          setAuthUser({ id: user.id, email: user.email ?? null });
          await flushSyncQueueNow();
          await pullLibraryFromCloud();
        } else {
          await ensureDemoSeeded();
        }
      }
      if (active) {
        await hydrateLibrary();
      }
    }

    void boot();
    return () => {
      active = false;
    };
  }, [hydrateLibrary, mode]);

  // Lazily generate page-1 WebP thumbnails for any local PDF missing one (e.g., seeded Demo PDF)
  useEffect(() => {
    if (!isHydrated) return;
    for (const doc of documents) {
      if (!doc.localThumbnailBlobKey && doc.localPdfBlobKey) {
        void ensureLocalThumbnailGenerated(doc).then((thumbKey) => {
          if (thumbKey) {
            setLocalThumbnailKey(doc.id, thumbKey);
          }
        });
      }
    }
  }, [documents, isHydrated, setLocalThumbnailKey]);

  const effectiveUserId = authUser?.id ?? LOCAL_DEMO_USER_ID;

  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      const pdfFiles = Array.from(files).filter(
        (f) =>
          f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
      );
      if (pdfFiles.length === 0) {
        toast.error('Please select one or more PDF files.');
        return;
      }

      setUploadingCount((c) => c + pdfFiles.length);
      for (const file of pdfFiles) {
        try {
          const doc = await ingestUploadedPdfFile({
            file,
            userId: effectiveUserId,
          });
          await upsertDocument(doc);
          toast.success(`Added "${doc.title}" (${doc.pageCount} pages)`);
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : `Failed to ingest ${file.name}`,
          );
        } finally {
          setUploadingCount((c) => Math.max(0, c - 1));
        }
      }
    },
    [effectiveUserId, upsertDocument],
  );

  const handleDeleteDoc = async (doc: DocumentRecord) => {
    const confirmed = window.confirm(
      `Remove "${doc.title}" and all its local annotations?`,
    );
    if (!confirmed) return;
    await removeDocument(doc.id);
    toast.success(`Removed "${doc.title}"`);
  };

  const handleSignOut = async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    await supabase.auth.signOut();
    setAuthUser(null);
    toast.success('Signed out');
  };

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const doc of documents) {
      for (const t of doc.tags) set.add(t);
    }
    return Array.from(set).sort();
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    if (!selectedTag) return documents;
    return documents.filter((d) => d.tags.includes(selectedTag));
  }, [documents, selectedTag]);

  return (
    <div
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setDraggingPdf(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setDraggingPdf(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingPdf(false);
        if (e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
      className="relative min-h-screen bg-[#09090b] text-zinc-100"
    >
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Full-window PDF Drag Overlay */}
      {draggingPdf && (
        <div className="pointer-events-none fixed inset-4 z-50 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-zinc-950/90 backdrop-blur-md">
          <Upload className="mb-3 h-8 w-8 text-sky-400" />
          <p className="text-base font-medium text-zinc-100">
            Drop PDFs to add to Lumina Library
          </p>
          <p className="mt-1 font-mono text-xs text-zinc-400">
            Immutable local-first storage · Auto page-1 WebP thumbnail
          </p>
        </div>
      )}

      {/* Top Sticky Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#09090b]/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950">
              <Sparkles className="h-4 w-4 text-zinc-100" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-50">
              Lumina
            </span>
            <Badge
              variant="outline"
              className="hidden gap-1 border-zinc-800 font-mono text-[10px] text-zinc-400 sm:inline-flex"
            >
              {mode === 'local-demo' ? (
                <>
                  <Database className="h-2.5 w-2.5" />
                  LOCAL DEMO
                </>
              ) : (
                <>
                  <Cloud className="h-2.5 w-2.5 text-emerald-400" />
                  {authUser ? 'CLOUD SYNC' : 'CLOUD READY'}
                </>
              )}
            </Badge>
          </div>

          {/* Global Cmd/Ctrl + K Trigger */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 w-full max-w-sm items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/90 px-3 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Search titles, tags, or highlights…
              </span>
            </span>
            <kbd className="hidden rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 sm:inline">
              ⌘K
            </kbd>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={uploadingCount > 0}
              onClick={() => fileInputRef.current?.click()}
              className="h-8 gap-1.5 text-xs"
            >
              {uploadingCount > 0 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {uploadingCount > 0 ? 'Processing…' : 'Upload PDF'}
              </span>
            </Button>

            {mode === 'cloud' &&
              (authUser ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleSignOut()}
                  className="h-8 gap-1.5 border-zinc-800 text-xs"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Sign Out</span>
                </Button>
              ) : (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 border-zinc-800 text-xs"
                >
                  <Link href="/login">
                    <LogIn className="h-3.5 w-3.5" />
                    Sign In
                  </Link>
                </Button>
              ))}
          </div>
        </div>
      </header>

      {/* Main Bookshelf Content */}
      <main className="mx-auto max-w-6xl px-5 py-8">
        {/* Filter Bar + Grid/List Toggle */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedTag(null)}
              className={cn(
                'rounded-full border px-3 py-1 font-mono text-[11px] transition-colors',
                selectedTag === null
                  ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
              )}
            >
              All ({documents.length})
            </button>

            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() =>
                  setSelectedTag(selectedTag === tag ? null : tag)
                }
                className={cn(
                  'rounded-full border px-3 py-1 font-mono text-[11px] transition-colors',
                  selectedTag === tag
                    ? 'border-sky-400/70 bg-sky-400/15 text-sky-300'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                )}
              >
                #{tag}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                viewMode === 'grid'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-200',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                viewMode === 'list'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-200',
              )}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Bookshelf Grid / List */}
        {!isHydrated ? (
          <div className="flex h-64 items-center justify-center gap-2 font-mono text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Hydrating local library…
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/50 px-6 py-16 text-center transition-colors hover:border-zinc-700"
          >
            <Upload className="mb-3 h-7 w-7 text-zinc-500" />
            <p className="text-sm font-medium text-zinc-200">
              Drop a PDF here or click to upload
            </p>
            <p className="mt-1 font-mono text-xs text-zinc-500">
              Original PDFs remain immutable · Annotations stay local-first
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {filteredDocuments.map((doc) => (
              <DocumentCard
                key={doc.id}
                doc={doc}
                readingState={readingStatesByDocId[doc.id]}
                onSelectTag={(t) => setSelectedTag(t)}
                onUpdateTags={(id, nextTags) => {
                  void updateDocumentTags(id, nextTags);
                }}
                onDelete={(d) => void handleDeleteDoc(d)}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredDocuments.map((doc) => (
              <DocumentListRow
                key={doc.id}
                doc={doc}
                readingState={readingStatesByDocId[doc.id]}
                onSelectTag={(t) => setSelectedTag(t)}
                onDelete={(d) => void handleDeleteDoc(d)}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}