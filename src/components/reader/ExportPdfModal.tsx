'use client';

import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  PenTool,
  ShieldCheck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  exportAnnotatedPdfBytes,
  loadImmutableSourcePdfBytes,
  triggerPdfBrowserDownload,
} from '@/lib/pdf/exportAnnotatedPdf';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';

interface ExportPdfModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  documentTitle: string;
  localPdfBlobKey: string | null;
}

export function ExportPdfModal({
  open,
  onOpenChange,
  documentId,
  documentTitle,
  localPdfBlobKey,
}: ExportPdfModalProps) {
  const byId = useAnnotationsStore((s) => s.byId);

  const [includeHighlights, setIncludeHighlights] = useState(true);
  const [includeImages, setIncludeImages] = useState(true);
  const [includeInk, setIncludeInk] = useState(true);
  const [includeNotesAppendix, setIncludeNotesAppendix] = useState(true);
  const [keepEditableInLumina, setKeepEditableInLumina] = useState(true);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');

  const counts = useMemo(() => {
    const active = Object.values(byId).filter((a) => a.deletedAt === null);
    return {
      highlights: active.filter((a) => a.type === 'highlight').length,
      images: active.filter((a) => a.type === 'image').length,
      ink: active.filter((a) => a.type === 'ink').length,
      notes: active.filter(
        (a) =>
          Boolean(a.noteMarkdown?.trim()) ||
          (a.type === 'highlight' && Boolean(a.quoteText?.trim())),
      ).length,
      allActive: active,
    };
  }, [byId]);

  const handleExport = async () => {
    setExporting(true);
    setProgress(5);
    setStage('Preparing immutable source PDF…');

    try {
      const sourcePdfBytes = await loadImmutableSourcePdfBytes({
        documentId,
        localPdfBlobKey,
      });

      const result = await exportAnnotatedPdfBytes({
        sourcePdfBytes,
        documentTitle,
        annotations: counts.allActive,
        options: {
          includeHighlights,
          includeImages,
          includeInk,
          includeNotesAppendix,
          keepEditableInLumina,
          onProgress: (pct, label) => {
            setProgress(pct);
            setStage(label);
          },
        },
      });

      triggerPdfBrowserDownload(result.bytes, documentTitle);
      toast.success(
        `Exported annotated PDF (${result.stats.highlightsDrawn} highlights, ${result.stats.imagesDrawn} images, ${result.stats.strokesDrawn} strokes)`,
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Annotated PDF export failed.',
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !exporting && onOpenChange(v)}>
      <DialogContent className="max-w-md p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <DialogTitle className="text-base font-semibold text-zinc-100">
              Export Annotated PDF
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs text-zinc-400">
              Burn selected study layers onto a fresh local copy via pdf-lib.
            </DialogDescription>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => onOpenChange(false)}
            aria-label="Close export modal"
            className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Layer Checkboxes */}
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3 py-2.5 text-xs hover:border-zinc-700">
            <span className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={includeHighlights}
                disabled={exporting}
                onChange={(e) => setIncludeHighlights(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              <Highlighter className="h-3.5 w-3.5 text-yellow-300" />
              <span className="text-zinc-200">Highlights (independent layers)</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {counts.highlights}
            </span>
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3 py-2.5 text-xs hover:border-zinc-700">
            <span className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={includeImages}
                disabled={exporting}
                onChange={(e) => setIncludeImages(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
              <span className="text-zinc-200">Pasted Images (WebP → PNG)</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {counts.images}
            </span>
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3 py-2.5 text-xs hover:border-zinc-700">
            <span className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={includeInk}
                disabled={exporting}
                onChange={(e) => setIncludeInk(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              <PenTool className="h-3.5 w-3.5 text-pink-400" />
              <span className="text-zinc-200">Vector Freehand Ink</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {counts.ink}
            </span>
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3 py-2.5 text-xs hover:border-zinc-700">
            <span className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={includeNotesAppendix}
                disabled={exporting}
                onChange={(e) => setIncludeNotesAppendix(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              <FileText className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-zinc-200">Append Study Notes Summary</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {counts.notes}
            </span>
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-sky-500/30 bg-sky-500/5 px-3 py-2.5 text-xs hover:border-sky-500/50">
            <span className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={keepEditableInLumina}
                disabled={exporting}
                onChange={(e) => setKeepEditableInLumina(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              <span className="text-sky-200">
                Keep Editable When Re-Uploaded to Lumina
              </span>
            </span>
          </label>
        </div>

        {/* Non-Destructive Guarantee Callout */}
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-[11px] text-emerald-200/85">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <p>
            <strong>Non-Destructive:</strong> Your original source PDF in
            storage is never modified. Compositing runs 100% locally in your
            browser.
          </p>
        </div>

        {/* Progress Bar */}
        {exporting && (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
              <span>{stage}</span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-sky-400 transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={exporting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="gap-1.5"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : progress === 100 ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {exporting ? 'Compositing PDF…' : 'Download Annotated PDF'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}