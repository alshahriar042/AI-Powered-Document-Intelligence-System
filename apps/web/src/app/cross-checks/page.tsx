'use client';
import { ArrowLeftRight, GitCompareArrows } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, Empty, ErrorBox, LoadingRows, PageHeader, Segmented } from '@/components/ui';
import { money, useApi } from '@/lib/api';

interface Side { id: string; invoiceNumber: string | null; total: string | null; sheetName: string | null; document: { originalName: string } }
interface Row {
  id: string;
  status: string;
  mismatches: { field: string; a: string | null; b: string | null }[] | null;
  invoiceA: Side | null;
  invoiceB: Side | null;
}

type Filter = 'mismatched' | 'missing_in_other_source' | 'matched' | '';

function SideCard({ s, highlight }: { s: Side | null; highlight?: boolean }) {
  if (!s) return <div className="rounded-lg border border-dashed border-slate-200 p-3 text-sm text-slate-400">No record in the other source</div>;
  return (
    <Link href={`/invoices/${s.id}`} className={`block rounded-lg border p-3 transition hover:border-brand-300 ${highlight ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50'}`}>
      <p className="truncate text-sm font-medium text-slate-900">{s.invoiceNumber ?? '(no number)'}</p>
      <p className="truncate text-xs text-slate-500">{s.document.originalName}{s.sheetName ? ` · ${s.sheetName}` : ''}</p>
      <p className="mt-1 text-sm font-semibold tabular-nums">{money(s.total)}</p>
    </Link>
  );
}

export default function CrossChecksPage() {
  const [status, setStatus] = useState<Filter>('mismatched');
  const { data, error } = useApi<Row[]>(`/cross-verifications${status ? `?status=${status}` : ''}`);
  return (
    <div>
      <PageHeader title="Cross-checks" description="The same invoice found in two sources (PDF ↔ PDF, PDF ↔ Excel), compared field by field." />
      <div className="mb-4">
        <Segmented label="Filter by result" value={status} onChange={setStatus} options={[
          { value: 'mismatched', label: 'Mismatched' }, { value: 'missing_in_other_source', label: 'Missing' },
          { value: 'matched', label: 'Matched' }, { value: '', label: 'All' },
        ]} />
      </div>
      <ErrorBox message={error} />
      {!data ? <Card padded={false}><LoadingRows /></Card> : !data.length ? (
        <Card><Empty icon={GitCompareArrows} title="No results">Upload a ledger (Excel/CSV) or the same invoice twice to see comparisons.</Empty></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.map((r) => (
            <div key={r.id} className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-card">
              <div className="mb-3 flex items-center justify-between"><Badge value={r.status} /></div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <SideCard s={r.invoiceA} highlight />
                <ArrowLeftRight className="h-4 w-4 text-slate-300" aria-hidden />
                <SideCard s={r.invoiceB} />
              </div>
              {!!r.mismatches?.length && (
                <div className="mt-3 overflow-hidden rounded-lg border border-red-100">
                  {r.mismatches.map((m) => (
                    <div key={m.field} className="grid grid-cols-3 gap-2 border-b border-red-50 bg-red-50/50 px-3 py-1.5 text-xs last:border-0">
                      <span className="font-medium text-slate-700">{m.field}</span>
                      <span className="tabular-nums text-slate-900">{m.a ?? '∅'}</span>
                      <span className="tabular-nums text-red-700">{m.b ?? '∅'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
