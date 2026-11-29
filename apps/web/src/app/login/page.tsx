'use client';
import { CheckCircle2, Loader2, ScanSearch } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { btnPrimary, ErrorBox, input } from '@/components/ui';

const POINTS = [
  'PDF, scans, photos, Excel and CSV in one place',
  'AI extraction that never invents values',
  'Totals, duplicates and cross-checks validated',
  'Search every document by keyword or meaning',
];

function LoginForm() {
  const next = useSearchParams().get('next') ?? '/';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
    });
    setBusy(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).message ?? 'Login failed');
    location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/'; // no open redirect
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" aria-hidden />
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15"><ScanSearch className="h-5 w-5" /></span>
          <span className="text-lg font-semibold">DocIntel</span>
        </div>
        <div className="relative">
          <h2 className="text-3xl font-semibold leading-tight">Turn business documents into<br />clean, verified data.</h2>
          <ul className="mt-8 space-y-3 text-brand-100">
            {POINTS.map((p) => <li key={p} className="flex items-center gap-3"><CheckCircle2 className="h-5 w-5 text-white" aria-hidden />{p}</li>)}
          </ul>
        </div>
        <p className="text-sm text-brand-200">AI-powered document intelligence</p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
            <p className="mt-1 text-sm text-slate-500">Sign in to review and search your documents.</p>
          </div>
          <ErrorBox message={error} />
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">
            <span>Email</span>
            <input name="email" type="email" required autoComplete="username" className={input} placeholder="you@company.com" />
          </label>
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">
            <span>Password</span>
            <input name="password" type="password" required autoComplete="current-password" className={input} />
          </label>
          <button disabled={busy} className={`${btnPrimary} w-full py-2.5`}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
