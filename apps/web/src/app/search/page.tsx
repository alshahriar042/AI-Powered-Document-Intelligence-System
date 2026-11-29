'use client';
import { ChevronRight, Loader2, Search, SearchX, SlidersHorizontal, Sparkles, Type } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Highlight, MatchView } from '@/components/match-view';
import { Badge, btnPrimary, Card, Empty, ErrorBox, FileIcon, input, PageHeader, Segmented, Snippet } from '@/components/ui';
import { api, day, money } from '@/lib/api';
import type { DocumentHit, SearchHit } from '@/lib/types';

/** One entry per document; its matching pages / sheets listed under it. */
function groupByDocument(hits: DocumentHit[]) {
  const groups = new Map<string, { first: DocumentHit; hits: DocumentHit[]; score?: string }>();
  for (const h of hits) {
    const g = groups.get(h.documentId);
    if (g) {
      g.hits.push(h);
      if (h.score && (!g.score || Number(h.score) > Number(g.score))) g.score = h.score;
    } else {
      groups.set(h.documentId, { first: h, hits: [h], score: h.score });
    }
  }
  return [...groups.values()];
}

type Scope = 'records' | 'documents';
type Mode = 'keyword' | 'semantic';
const RECORD_FILTERS = ['supplier', 'dateFrom', 'dateTo', 'minTotal', 'maxTotal', 'status'] as const;
const DOC_FILTERS = ['type', 'kind', 'status'] as const;
const EXAMPLES: Record<Scope, Record<Mode, string[]>> = {
  records: { keyword: ['INV-2026', 'Bengal Paper', 'chair'], semantic: ['office furniture', 'printing supplies', 'delivery services'] },
  documents: { keyword: ['relocation', 'minutes', 'ledger'], semantic: ['notice about moving the office', 'meeting about budget'] },
};

export default function SearchPage() {
  const [scope, setScope] = useState<Scope>('records');
  const [mode, setMode] = useState<Mode>('keyword');
  const [q, setQ] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [records, setRecords] = useState<SearchHit[] | null>(null);
  const [docs, setDocs] = useState<DocumentHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastQuery, setLastQuery] = useState('');

  async function run(form: HTMLFormElement, text = q) {
    setLastQuery(text);
    const data = new FormData(form);
    const params = new URLSearchParams({ mode, scope, limit: '50' });
    if (text.trim()) params.set('q', text.trim());
    for (const k of scope === 'records' ? RECORD_FILTERS : DOC_FILTERS) {
      const v = String(data.get(k) ?? '').trim();
      if (v) params.set(k, v);
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ results: unknown[] }>(`/search?${params}`);
      if (scope === 'records') { setRecords(res.results as SearchHit[]); setDocs(null); } else { setDocs(res.results as DocumentHit[]); setRecords(null); }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const onSubmit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); run(e.currentTarget); };
  const reset = () => { setRecords(null); setDocs(null); };
  const results = scope === 'records' ? records : docs;

  return (
    <div>
      <PageHeader title="Search" description="Find invoices and receipts by their fields, or any document by what it says." />
      <form onSubmit={onSubmit} id="search-form" className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="What to search" value={scope} onChange={(v) => { setScope(v); reset(); }}
            options={[{ value: 'records', label: 'Invoices & receipts' }, { value: 'documents', label: 'All documents' }]} />
          <Segmented label="Search mode" value={mode} onChange={(v) => { setMode(v); reset(); }}
            options={[{ value: 'keyword', label: <><Type className="h-3.5 w-3.5" aria-hidden />Keyword</> },
              { value: 'semantic', label: <><Sparkles className="h-3.5 w-3.5" aria-hidden />By meaning</> }]} />
        </div>

        <div className="mt-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search text" className={`${input} py-3 pl-11 text-base`}
              placeholder={mode === 'semantic' ? 'Describe what you are looking for…'
                : scope === 'records' ? 'Invoice number, supplier or any word in the invoice' : 'Any word or phrase, or a file name'} />
          </div>
          <button type="button" onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition ${showFilters ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Filters</span>
          </button>
          <button className={`${btnPrimary} px-5`} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}Search
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          Try:
          {EXAMPLES[scope][mode].map((ex) => (
            <button key={ex} type="button" className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600 hover:bg-brand-50 hover:text-brand-700"
              onClick={(e) => { setQ(ex); run((e.currentTarget as HTMLButtonElement).form!, ex); }}>{ex}</button>
          ))}
        </div>

        <div className={showFilters ? 'mt-4 border-t border-slate-100 pt-4' : 'hidden'}>
          {scope === 'records' ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <input name="supplier" aria-label="Supplier" placeholder="Supplier" className={input} />
              <input name="dateFrom" aria-label="Date from" type="date" className={input} />
              <input name="dateTo" aria-label="Date to" type="date" className={input} />
              <input name="minTotal" aria-label="Minimum total" type="number" min="0" step="0.01" placeholder="Min total" className={input} />
              <input name="maxTotal" aria-label="Maximum total" type="number" min="0" step="0.01" placeholder="Max total" className={input} />
              <select name="status" aria-label="Status" className={input} defaultValue="">
                <option value="">Any status</option><option value="completed">Completed</option><option value="needs_review">Needs review</option>
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:w-2/3">
              <select name="type" aria-label="Document contains" className={input} defaultValue="">
                <option value="">Any content</option><option value="invoice">Invoices</option><option value="receipt">Receipts</option>
                <option value="mixed">Mixed</option><option value="other">No invoice / receipt</option>
              </select>
              <select name="kind" aria-label="File format" className={input} defaultValue="">
                <option value="">Any format</option>{['pdf', 'image', 'xlsx', 'xls', 'csv'].map((k) => <option key={k} value={k}>{k.toUpperCase()}</option>)}
              </select>
              <select name="status" aria-label="Status" className={input} defaultValue="">
                <option value="">Any status</option><option value="completed">Completed</option><option value="needs_review">Needs review</option><option value="failed">Failed</option>
              </select>
            </div>
          )}
        </div>
      </form>

      <div className="mt-6"><ErrorBox message={error} /></div>

      {results && (
        <Card padded={false} title={docs
          ? `${groupByDocument(docs).length} document${groupByDocument(docs).length === 1 ? '' : 's'}`
          : `${results.length} result${results.length === 1 ? '' : 's'}`}>
          {!results.length ? <Empty icon={SearchX} title="No matches">Try other words, the other search mode, or fewer filters.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {records?.map((h) => (
                <li key={h.id}>
                  <Link href={`/invoices/${h.id}`} className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                        {h.invoiceNumber ?? <span className="italic text-slate-400">no number</span>}<Badge value={h.documentType} /><Badge value={h.status} />
                      </p>
                      <p className="truncate text-xs text-slate-500">{h.supplier ?? 'unknown supplier'} · {day(h.invoiceDate)} · {h.documentName}{h.sheetName ? ` · ${h.sheetName}` : ` · p.${h.pageFrom}`}</p>
                    </div>
                    {mode === 'semantic' && h.score && <span className="hidden rounded-full bg-brand-50 px-2 py-0.5 text-xs tabular-nums text-brand-700 sm:inline">{(Number(h.score) * 100).toFixed(0)}% match</span>}
                    <span className="text-sm font-semibold tabular-nums">{money(h.total, h.currency)}</span>
                    <ChevronRight className="h-4 w-4 text-slate-300" aria-hidden />
                  </Link>
                </li>
              ))}
              {docs && groupByDocument(docs).map((g) => (
                <li key={g.first.documentId} className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <FileIcon kind={g.first.kind} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/documents/${g.first.documentId}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                        <Highlight text={g.first.documentName} q={lastQuery} />
                      </Link>
                      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        {g.hits.filter((h) => h.pageNo || h.sheetName).length > 0
                          ? `matches on ${g.hits.filter((h) => h.pageNo || h.sheetName).map((h) => (h.sheetName ? `sheet ${h.sheetName}` : `page ${h.pageNo}`)).join(', ')}`
                          : 'file name matches'}
                        {g.first.detectedType && <Badge value={g.first.detectedType} />}
                      </p>
                    </div>
                    {g.score && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs tabular-nums text-brand-700">{(Number(g.score) * 100).toFixed(0)}% match</span>}
                  </div>
                  {g.hits.filter((h) => h.pageNo || h.sheetName).map((h, i) => (
                    <div key={i} className="ml-12 mt-2">
                      {g.hits.length > 1 && <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{h.sheetName ? `Sheet ${h.sheetName}` : `Page ${h.pageNo}`}</p>}
                      {h.match ? <MatchView m={h.match} q={lastQuery} /> : <div className="mt-1 line-clamp-3"><Snippet text={h.snippet} /></div>}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
