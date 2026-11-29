'use client';
import {
  AlertCircle, CheckCircle2, Clock, FileImage, FileSpreadsheet, FileText, Loader2, XCircle, type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

/* ---------- status & type badges ---------- */

const TONE: Record<string, { cls: string; dot: string; label?: string }> = {
  queued: { cls: 'bg-slate-100 text-slate-700 ring-slate-200', dot: 'bg-slate-400' },
  processing: { cls: 'bg-blue-50 text-blue-700 ring-blue-200', dot: 'bg-blue-500 animate-pulse' },
  completed: { cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  needs_review: { cls: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500', label: 'needs review' },
  failed: { cls: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500' },
  matched: { cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  mismatched: { cls: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500' },
  missing_in_other_source: { cls: 'bg-slate-100 text-slate-700 ring-slate-200', dot: 'bg-slate-400', label: 'missing in other source' },
  error: { cls: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500' },
  warning: { cls: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500' },
  review: { cls: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
  invoice: { cls: 'bg-sky-50 text-sky-700 ring-sky-200', dot: 'bg-sky-500' },
  receipt: { cls: 'bg-teal-50 text-teal-700 ring-teal-200', dot: 'bg-teal-500' },
  mixed: { cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200', dot: 'bg-indigo-500' },
  other: { cls: 'bg-slate-100 text-slate-600 ring-slate-200', dot: 'bg-slate-400', label: 'no invoice' },
};

export function Badge({ value }: { value: string }) {
  const t = TONE[value] ?? { cls: 'bg-slate-100 text-slate-700 ring-slate-200', dot: 'bg-slate-400' };
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${t.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} aria-hidden />
      {t.label ?? value.replace(/_/g, ' ')}
    </span>
  );
}

export function StatusIcon({ status, className = 'h-4 w-4' }: { status: string; className?: string }) {
  if (status === 'completed') return <CheckCircle2 className={`${className} text-emerald-500`} aria-hidden />;
  if (status === 'failed') return <XCircle className={`${className} text-red-500`} aria-hidden />;
  if (status === 'needs_review') return <AlertCircle className={`${className} text-amber-500`} aria-hidden />;
  if (status === 'processing') return <Loader2 className={`${className} animate-spin text-blue-500`} aria-hidden />;
  return <Clock className={`${className} text-slate-400`} aria-hidden />;
}

/* ---------- surfaces ---------- */

export function Card({ title, icon: Icon, children, actions, className = '', padded = true }: {
  title?: ReactNode; icon?: LucideIcon; children: ReactNode; actions?: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={`rounded-xl border border-slate-200/80 bg-white shadow-card ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          {title && (
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              {Icon && <Icon className="h-4 w-4 text-slate-400" aria-hidden />}
              {title}
            </h2>
          )}
          {actions}
        </div>
      )}
      <div className={padded ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions, children }: {
  title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {message}
    </div>
  );
}

export function Notice({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <div role="status" className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${ok
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {ok ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <AlertCircle className="h-4 w-4" aria-hidden />}
      {children}
    </div>
  );
}

export function Empty({ icon: Icon = FileText, title, children }: { icon?: LucideIcon; title?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3"><Icon className="h-6 w-6 text-slate-400" aria-hidden /></div>
      {title && <p className="text-sm font-medium text-slate-700">{title}</p>}
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`relative overflow-hidden rounded bg-slate-200/70 ${className}`}>
    <div className="absolute inset-0 -translate-x-full animate-[shimmer_1.4s_infinite] bg-gradient-to-r from-transparent via-white/60 to-transparent" />
  </div>;
}

export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return <div className="space-y-3 p-5">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>;
}

/* ---------- controls ---------- */

const base = 'inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition disabled:pointer-events-none disabled:opacity-50';
export const btn = `${base} border border-slate-200 bg-white px-3 py-2 text-slate-700 shadow-sm hover:bg-slate-50 hover:border-slate-300`;
export const btnPrimary = `${base} bg-brand-600 px-3.5 py-2 text-white shadow-sm hover:bg-brand-700`;
export const btnGhost = `${base} px-2.5 py-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900`;
export const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 transition focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: ReactNode; count?: number }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${value === o.value
            ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
          {o.label}
          {o.count !== undefined && <span className={`rounded-full px-1.5 text-xs ${value === o.value ? 'bg-brand-50 text-brand-700' : 'bg-slate-200 text-slate-600'}`}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------- small helpers ---------- */

export function FileIcon({ kind, className = 'h-9 w-9' }: { kind: string; className?: string }) {
  const map: Record<string, [LucideIcon, string]> = {
    pdf: [FileText, 'bg-red-50 text-red-600'],
    image: [FileImage, 'bg-violet-50 text-violet-600'],
    xlsx: [FileSpreadsheet, 'bg-emerald-50 text-emerald-600'],
    xls: [FileSpreadsheet, 'bg-emerald-50 text-emerald-600'],
    csv: [FileSpreadsheet, 'bg-teal-50 text-teal-600'],
  };
  const [Icon, cls] = map[kind] ?? [FileText, 'bg-slate-100 text-slate-500'];
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-lg ${cls} ${className}`}><Icon className="h-1/2 w-1/2" aria-hidden /></span>;
}

export function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Renders a search snippet whose matches are wrapped in [[ ]] by the API, without injecting HTML. */
export function Snippet({ text }: { text: string | null }) {
  if (!text) return null;
  const parts = text.split(/(\[\[.*?\]\])/g);
  return (
    <span className="text-sm leading-relaxed text-slate-600">
      {parts.map((p, i) => (p.startsWith('[[') ? <mark key={i} className="rounded bg-amber-100 px-0.5 text-slate-900">{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>))}
    </span>
  );
}
