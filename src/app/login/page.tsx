'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Mail, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';

export default function LoginPage() {
  const cloudConfigured = isSupabaseConfigured();
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleMagicLink = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      toast.error('Supabase credentials are not configured.');
      return;
    }

    setSending(true);
    try {
      const origin =
        process.env.NEXT_PUBLIC_APP_URL?.trim() || window.location.origin;
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          emailRedirectTo: `${origin}/auth/callback`,
        },
      });
      if (error) throw error;
      setSent(true);
      toast.success('Check your inbox for the magic sign-in link.');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to send sign-in link.',
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="mb-6">
        <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5">
          <Link href="/">
            <ArrowLeft className="h-4 w-4" />
            Back to Library
          </Link>
        </Button>
      </div>

      <div className="rounded-2xl border border-border bg-card p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-zinc-900">
            <Sparkles className="h-4 w-4 text-zinc-100" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-zinc-100">
              Sign in to Lumina Cloud Sync
            </h1>
            <p className="text-xs text-muted-foreground">
              Cross-device Realtime annotations &amp; Cloudflare R2 library
            </p>
          </div>
        </div>

        {!cloudConfigured ? (
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-xs text-zinc-300">
            <p>
              Supabase environment variables are not configured. Lumina is
              running in <strong>Local-Only Demo Mode</strong> backed by
              IndexedDB.
            </p>
            <Button asChild size="sm" className="w-full">
              <Link href="/">Continue in Local Demo Mode</Link>
            </Button>
          </div>
        ) : sent ? (
          <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
            <p className="font-medium">Magic link sent to {email}</p>
            <p className="opacity-80">
              Open the link on this device to authenticate your session and
              automatically flush queued local annotations.
            </p>
          </div>
        ) : (
          <form onSubmit={handleMagicLink} className="space-y-3">
            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Email address</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@university.edu"
                className="h-9 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500/60 focus:outline-none"
              />
            </label>
            <Button type="submit" disabled={sending} className="w-full gap-2">
              <Mail className="h-4 w-4" />
              {sending ? 'Sending link…' : 'Send Magic Sign-In Link'}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
