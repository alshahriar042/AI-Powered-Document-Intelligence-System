'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const STATUS: Record<string, string> = {
  queued: 'bg-slate-100 text-slate-700',
  processing: 'bg-blue-100 text-blue-800',
  completed: 'bg-emerald-100 text-emerald-800',
  needs_review: 'bg-amber-100 text-amber-900',
  failed: 'bg-red-100 text-red-800',
  matched: 'bg-emerald-100 text-emerald-800',
  mismatched: 'bg-red-100 text-red-800',
  missing_in_other_source: 'bg-slate-100 text-slate-700',
  error: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-900',
  review: 'bg-violet-100 text-violet-800',
  invoice: 'bg-sky-100 text-sky-800',
  receipt: 'bg-teal-100 text-teal-800',
  mixed: 'bg-indigo-100 text-indigo-800',
  other: 'bg-slate-100 text-slate-600',
};

/** Renders a search snippet whose matches are wrapped in [[ ]] by the API, without injecting HTML. */
export function Snippet({ text }: { text: string | null }) {
  if (!text) return null;
  const parts = text.split(/(\[\[.*?\]\])/g);
  return (
    <span className="text-xs text-slate-600">
      {parts.map((p, i) => (p.startsWith('[[') ? <mark key={i} className="bg-yellow-200">{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>))}
    </span>
  );
}

export function Badge({ value }: { value: string }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${STATUS[value] ?? 'bg-slate-100 text-slate-700'}`}>
      {value.replace(/_/g, ' ')}
    </span>
  );
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="font-semibold text-slate-800">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
}

export const btn =
  'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export const btnPrimary =
  'inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50';
export const input = 'w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';

const NAV = [
  ['/', 'Dashboard'],
  ['/upload', 'Upload'],
  ['/documents', 'Documents'],
  ['/review', 'Review queue'],
  ['/cross-checks', 'Cross-checks'],
  ['/search', 'Search'],
];

export function Nav() {
  const path = usePathname();
  if (path.startsWith('/login')) return null;
  const logout = async () => {
    await fetch('/api/session', { method: 'DELETE' });
    location.href = '/login';
  };
  return (
    <header className="border-b border-slate-200 bg-white">
      <nav className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 px-4 py-2" aria-label="Main">
        <span className="mr-4 font-bold text-blue-700">DocIntel</span>
        {NAV.map(([href, label]) => {
          const active = href === '/' ? path === '/' : path.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={active ? 'page' : undefined}
              className={`rounded px-3 py-1.5 text-sm ${active ? 'bg-blue-50 font-medium text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}>
              {label}
            </Link>
          );
        })}
        <button onClick={logout} className="ml-auto text-sm text-slate-500 hover:text-slate-800">Log out</button>
      </nav>
    </header>
  );
}
