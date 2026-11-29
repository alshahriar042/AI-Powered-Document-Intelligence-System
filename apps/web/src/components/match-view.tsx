'use client';
import { Banknote, CalendarDays, Check, Copy, Mail, Phone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { DocMatch, Entities } from '@/lib/types';

function terms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).map((t) => t.replace(/^[^\w@]+|[^\w@]+$/g, '')).filter((t) => t.length >= 2))];
}

/** Highlights the search terms inside a piece of text (no HTML injection). */
export function Highlight({ text, q }: { text: string; q: string }) {
  const ts = terms(q);
  if (!ts.length) return <>{text}</>;
  const re = new RegExp(`(${ts.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-amber-100 px-0.5 text-slate-900">{p}</mark> : <span key={i}>{p}</span>))}</>;
}

function CopyChip({ icon, value, href, tone }: { icon: ReactNode; value: string; href?: string; tone: string }) {
  const [done, setDone] = useState(false);
  const copy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1200);
    } catch { /* clipboard blocked: nothing to do */ }
  };
  const body = <span className="inline-flex items-center gap-1.5">{icon}<span className="tabular-nums">{value}</span></span>;
  return (
    <span className={`group inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ring-1 ring-inset ${tone}`}>
      {href ? <a href={href} onClick={(e) => e.stopPropagation()} className="hover:underline">{body}</a> : body}
      <button type="button" onClick={copy} aria-label={`Copy ${value}`} className="rounded p-0.5 opacity-60 hover:bg-white/60 hover:opacity-100">
        {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      </button>
    </span>
  );
}

export function EntityChips({ e }: { e: Entities }) {
  const has = e.emails.length + e.phones.length + e.amounts.length + e.dates.length;
  if (!has) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {e.emails.map((v) => <CopyChip key={v} value={v} href={`mailto:${v}`} tone="bg-sky-50 text-sky-800 ring-sky-200" icon={<Mail className="h-3.5 w-3.5" aria-hidden />} />)}
      {e.phones.map((v) => <CopyChip key={v} value={v} href={`tel:${v.replace(/[^\d+]/g, '')}`} tone="bg-emerald-50 text-emerald-800 ring-emerald-200" icon={<Phone className="h-3.5 w-3.5" aria-hidden />} />)}
      {e.amounts.map((v) => <CopyChip key={v} value={v} tone="bg-violet-50 text-violet-800 ring-violet-200" icon={<Banknote className="h-3.5 w-3.5" aria-hidden />} />)}
      {e.dates.map((v) => <CopyChip key={v} value={v} tone="bg-amber-50 text-amber-800 ring-amber-200" icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden />} />)}
    </div>
  );
}

const isEntityCell = (c: string, e: Entities) => [...e.emails, ...e.phones].some((v) => c.includes(v));

/** One organised search hit: table rows as record cards, or the matching paragraph. */
export function MatchView({ m, q }: { m: DocMatch; q: string }) {
  if (m.kind === 'text') {
    return (
      <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2">
        {m.context.map((l, i) => <p key={i} className="text-sm leading-relaxed text-slate-700"><Highlight text={l} q={q} /></p>)}
        <EntityChips e={m.entities} />
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      {m.rows.map((r, i) => {
        const [title, ...rest] = r.cells;
        const labels = m.header?.slice(1);
        const fields = rest.map((v, k) => ({ label: labels?.[k] || null, value: v })).filter((f) => f.value && !isEntityCell(f.value, r.entities));
        return (
          <div key={i} className="rounded-lg border border-slate-200 bg-white px-3.5 py-3">
            <p className="text-sm font-semibold text-slate-900">
              {m.header?.[0] && <span className="mr-1.5 text-xs font-normal uppercase tracking-wide text-slate-400">{m.header[0]}</span>}
              <Highlight text={title || '—'} q={q} />
            </p>
            {fields.length > 0 && (
              <dl className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                {fields.map((f, k) => (
                  <div key={k} className="flex gap-1.5">
                    {f.label && <dt className="text-slate-400">{f.label}:</dt>}
                    <dd className="text-slate-700"><Highlight text={f.value} q={q} /></dd>
                  </div>
                ))}
              </dl>
            )}
            <EntityChips e={r.entities} />
          </div>
        );
      })}
      {m.more > 0 && <p className="text-xs text-slate-500">+ {m.more} more matching row{m.more === 1 ? '' : 's'} on this page</p>}
    </div>
  );
}
