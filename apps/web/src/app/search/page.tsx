'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Badge, btnPrimary, Card, Empty, ErrorBox, input } from '@/components/ui';
import { api, day, money } from '@/lib/api';
import type { SearchHit } from '@/lib/types';

const FILTERS = ['supplier', 'dateFrom', 'dateTo', 'minTotal', 'maxTotal', 'status'] as const;

export default function SearchPage() {
  const [mode, setMode] = useState<'keyword' | 'semantic'>('keyword');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const params = new URLSearchParams({ mode, limit: '50' });
    for (const k of ['q', ...FILTERS]) {
      const v = String(form.get(k) ?? '').trim();
      if (v) params.set(k, v);
    }
    setBusy(true);
    setError(null);
    try {
      setHits((await api<{ results: SearchHit[] }>(`/search?${params}`)).results);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Search</h1>
      <form onSubmit={run} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex gap-2">
          <input name="q" aria-label="Search text" className={input}
            placeholder={mode === 'keyword' ? 'Invoice number, supplier, or any word in the document' : 'Describe what you are looking for, e.g. "office furniture bought in October"'} />
          <button className={btnPrimary} disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
        </div>
        <fieldset className="flex gap-4 text-sm">
          <legend className="sr-only">Search mode</legend>
          {(['keyword', 'semantic'] as const).map((m) => (
            <label key={m} className="flex items-center gap-1">
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} /> {m === 'keyword' ? 'Keyword' : 'Semantic (by meaning)'}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          <input name="supplier" aria-label="Supplier" placeholder="Supplier" className={input} />
          <input name="dateFrom" aria-label="Date from" type="date" className={input} />
          <input name="dateTo" aria-label="Date to" type="date" className={input} />
          <input name="minTotal" aria-label="Minimum total" type="number" min="0" step="0.01" placeholder="Min total" className={input} />
          <input name="maxTotal" aria-label="Maximum total" type="number" min="0" step="0.01" placeholder="Max total" className={input} />
          <select name="status" aria-label="Status" className={input} defaultValue="">
            <option value="">Any status</option>
            <option value="completed">Completed</option>
            <option value="needs_review">Needs review</option>
          </select>
        </div>
      </form>
      <ErrorBox message={error} />
      {hits && (
        <Card title={`${hits.length} result(s)`}>
          {!hits.length ? <Empty>No matches.</Empty> : (
            <div className="overflow-x-auto">
              <table>
                <thead><tr><th>Invoice</th><th>Supplier</th><th>Date</th><th className="text-right">Total</th><th>Status</th><th>Document</th>{mode === 'semantic' && <th>Score</th>}</tr></thead>
                <tbody>
                  {hits.map((h) => (
                    <tr key={h.id}>
                      <td><Link className="text-blue-700 hover:underline" href={`/invoices/${h.id}`}>{h.invoiceNumber ?? '(no number)'}</Link></td>
                      <td>{h.supplier ?? '—'}</td>
                      <td className="whitespace-nowrap">{day(h.invoiceDate)}</td>
                      <td className="text-right tabular-nums">{money(h.total, h.currency)}</td>
                      <td><Badge value={h.status} /></td>
                      <td className="text-xs text-slate-500">{h.documentName}{h.sheetName ? ` · ${h.sheetName}` : ` · p.${h.pageFrom}`}</td>
                      {mode === 'semantic' && <td className="tabular-nums text-xs">{h.score}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
