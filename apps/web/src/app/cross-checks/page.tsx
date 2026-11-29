'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, Empty, ErrorBox } from '@/components/ui';
import { money, useApi } from '@/lib/api';

interface Side { id: string; invoiceNumber: string | null; total: string | null; sheetName: string | null; document: { originalName: string } }
interface Row {
  id: string;
  status: string;
  mismatches: { field: string; a: string | null; b: string | null }[] | null;
  invoiceA: Side | null;
  invoiceB: Side | null;
}

const label = (s: Side) => `${s.document.originalName}${s.sheetName ? ` · ${s.sheetName}` : ''}`;

export default function CrossChecksPage() {
  const [status, setStatus] = useState('mismatched');
  const { data, error } = useApi<Row[]>(`/cross-verifications${status ? `?status=${status}` : ''}`);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Cross-checks</h1>
        <select aria-label="Filter by result" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
          <option value="mismatched">Mismatched</option>
          <option value="missing_in_other_source">Missing in other source</option>
          <option value="matched">Matched</option>
          <option value="">All</option>
        </select>
      </div>
      <p className="text-sm text-slate-500">The same invoice number found in two sources (PDF↔PDF or PDF↔Excel), compared field by field.</p>
      <ErrorBox message={error} />
      <Card>
        {!data?.length ? <Empty>No results.</Empty> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th>Result</th><th>Source A</th><th>Source B</th><th>Differences</th></tr></thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id}>
                    <td><Badge value={r.status} /></td>
                    <td>{r.invoiceA && <Link className="text-blue-700 hover:underline" href={`/invoices/${r.invoiceA.id}`}>{r.invoiceA.invoiceNumber}</Link>}
                      <div className="text-xs text-slate-500">{r.invoiceA && `${label(r.invoiceA)} · ${money(r.invoiceA.total)}`}</div></td>
                    <td>{r.invoiceB ? <><Link className="text-blue-700 hover:underline" href={`/invoices/${r.invoiceB.id}`}>{r.invoiceB.invoiceNumber}</Link>
                      <div className="text-xs text-slate-500">{label(r.invoiceB)} · {money(r.invoiceB.total)}</div></> : <span className="text-slate-400">—</span>}</td>
                    <td className="text-xs">
                      {r.mismatches?.map((m) => <div key={m.field}><b>{m.field}</b>: {m.a ?? '∅'} vs {m.b ?? '∅'}</div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
