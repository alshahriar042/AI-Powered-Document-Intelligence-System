'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Badge, btnPrimary, Card, Empty, ErrorBox, input, Snippet } from '@/components/ui';
import { api, day, money } from '@/lib/api';
import type { DocumentHit, SearchHit } from '@/lib/types';

type Scope = 'records' | 'documents';
const RECORD_FILTERS = ['supplier', 'dateFrom', 'dateTo', 'minTotal', 'maxTotal', 'status'] as const;
const DOC_FILTERS = ['type', 'kind', 'status'] as const;

export default function SearchPage() {
  const [scope, setScope] = useState<Scope>('records');
  const [mode, setMode] = useState<'keyword' | 'semantic'>('keyword');
  const [records, setRecords] = useState<SearchHit[] | null>(null);
  const [docs, setDocs] = useState<DocumentHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const params = new URLSearchParams({ mode, scope, limit: '50' });
    for (const k of ['q', ...(scope === 'records' ? RECORD_FILTERS : DOC_FILTERS)]) {
      const v = String(form.get(k) ?? '').trim();
      if (v) params.set(k, v);
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ results: unknown[] }>(`/search?${params}`);
      if (scope === 'records') {
        setRecords(res.results as SearchHit[]);
        setDocs(null);
      } else {
        setDocs(res.results as DocumentHit[]);
        setRecords(null);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const switchScope = (s: Scope) => {
    setScope(s);
    setRecords(null);
    setDocs(null);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Search</h1>
      <form onSubmit={run} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div role="tablist" aria-label="What to search" className="flex gap-1">
          {([['records', 'Invoices & receipts'], ['documents', 'All documents']] as const).map(([s, label]) => (
            <button key={s} type="button" role="tab" aria-selected={scope === s} onClick={() => switchScope(s)}
              className={`rounded-md px-3 py-1.5 text-sm ${scope === s ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input name="q" aria-label="Search text" className={input}
            placeholder={mode === 'semantic'
              ? 'Describe what you are looking for, e.g. "office furniture bought in October"'
              : scope === 'records' ? 'Invoice number, supplier, or any word in the invoice' : 'Any word or phrase in any document, or a file name'} />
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
        {scope === 'records' ? (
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
        ) : (
          <div className="grid grid-cols-3 gap-2 md:w-2/3">
            <select name="type" aria-label="Document contains" className={input} defaultValue="">
              <option value="">Any content</option>
              <option value="invoice">Invoices</option>
              <option value="receipt">Receipts</option>
              <option value="mixed">Mixed</option>
              <option value="other">No invoice / receipt</option>
            </select>
            <select name="kind" aria-label="File format" className={input} defaultValue="">
              <option value="">Any format</option>
              {['pdf', 'image', 'xlsx', 'xls', 'csv'].map((k) => <option key={k} value={k}>{k.toUpperCase()}</option>)}
            </select>
            <select name="status" aria-label="Status" className={input} defaultValue="">
              <option value="">Any status</option>
              <option value="completed">Completed</option>
              <option value="needs_review">Needs review</option>
              <option value="failed">Failed</option>
            </select>
          </div>
        )}
      </form>
      <ErrorBox message={error} />

      {records && (
        <Card title={`${records.length} result(s)`}>
          {!records.length ? <Empty>No matches.</Empty> : (
            <div className="overflow-x-auto">
              <table>
                <thead><tr><th>Number</th><th>Type</th><th>Supplier</th><th>Date</th><th className="text-right">Total</th><th>Status</th><th>Document</th>{mode === 'semantic' && <th>Score</th>}</tr></thead>
                <tbody>
                  {records.map((h) => (
                    <tr key={h.id}>
                      <td><Link className="text-blue-700 hover:underline" href={`/invoices/${h.id}`}>{h.invoiceNumber ?? '(no number)'}</Link></td>
                      <td><Badge value={h.documentType} /></td>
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

      {docs && (
        <Card title={`${docs.length} result(s)`}>
          {!docs.length ? <Empty>No matches.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {docs.map((h, i) => (
                <li key={`${h.documentId}-${h.pageNo}-${h.sheetName}-${i}`} className="py-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Link className="font-medium text-blue-700 hover:underline" href={`/documents/${h.documentId}`}>{h.documentName}</Link>
                    <span className="text-xs text-slate-500">
                      {h.sheetName ? `sheet ${h.sheetName}` : h.pageNo ? `page ${h.pageNo}` : h.kind}
                    </span>
                    {h.detectedType && <Badge value={h.detectedType} />}
                    <Badge value={h.status} />
                    {h.score && <span className="ml-auto text-xs tabular-nums text-slate-500">score {h.score}</span>}
                  </div>
                  <Snippet text={h.snippet} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
