'use client';

import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function ReaderErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#09090b] px-6 text-center text-zinc-100">
      <div className="max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-xl">
        <AlertTriangle className="mx-auto mb-3 h-7 w-7 text-amber-400" />
        <h1 className="text-base font-semibold">Reader encountered an error</h1>
        <p className="mt-2 text-xs text-zinc-400">
          {error.message ||
            'An unexpected error occurred while rendering this PDF.'}
        </p>
        <div className="mt-5 flex items-center justify-center gap-2">
          <Button size="sm" onClick={reset} className="gap-1.5">
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/">Return to Library</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}