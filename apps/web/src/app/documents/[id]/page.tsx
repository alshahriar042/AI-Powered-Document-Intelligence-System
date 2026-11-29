'use client';
import Link from 'next/link';
import { use } from 'react';
import { Badge, btn, Card, Empty, ErrorBox } from '@/components/ui';
import { api, day, money, useApi } from '@/lib/api';
import type { DocumentDetail, Invoice } from '@/lib/types';

const ACTIVE = ['queued', 'processing'];

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const doc = useApi<DocumentDetail>(`/documents/${id}`, 3000);
  const active = doc.data ? ACTIVE.includes(doc.data.status) : true;
  const invoices = useApi<Invoice[]>(`/documents/${id}/invoices`, active ? 3000 : undefined);

  if (doc.error) return <ErrorBox message={doc.error} />;
  const d = doc.data;
  if (!d) return <p className="text-slate-500">Loading…</p>;

  const reprocess = async () => {
    await api(`/documents/${id}/reprocess`, { method: 'POST' });
    doc.reload();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="break-all text-2xl font-semibold">{d.originalName}</h1>
        <Badge value={d.status} />
        {d.detectedType && <Badge value={d.detectedType} />}
        <button className={`${btn} ml-auto`} onClick={reprocess} disabled={active}>Reprocess</button>
      </div>
      <p className="text-sm text-slate-500">
        {d.kind} · {(d.size / 1024).toFixed(0)} KB · {d.pageCount ?? '?'} page(s)/sheet(s) · uploaded {new Date(d.createdAt).toLocaleString()}
      </p>
      {d.errorMessage && <ErrorBox message={`${d.errorCode}: ${d.errorMessage}`} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title={`Invoices & receipts (${invoices.data?.length ?? 0})`}>
            {!invoices.data?.length ? (
              <Empty>
                {active
                  ? 'Processing…'
                  : d.detectedType === 'other'
                    ? 'No invoice or receipt in this document. Its text is stored and can be found with Search → Documents.'
                    : 'No invoices found in this document.'}
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <table>
                  <thead><tr><th>Number</th><th>Type</th><th>Source</th><th>Supplier</th><th>Date</th><th className="text-right">Total</th><th>Status</th><th>Open issues</th></tr></thead>
                  <tbody>
                    {invoices.data.map((i) => (
                      <tr key={i.id}>
                        <td><Link className="text-blue-700 hover:underline" href={`/invoices/${i.id}`}>{i.invoiceNumber ?? '(no number)'}</Link></td>
                        <td><Badge value={i.documentType} /></td>
                        <td className="text-xs text-slate-500">{i.sheetName ? `sheet ${i.sheetName}` : `p. ${i.pageFrom}${i.pageTo !== i.pageFrom ? `–${i.pageTo}` : ''}`}</td>
                        <td>{i.supplier ?? '—'}</td>
                        <td className="whitespace-nowrap">{day(i.invoiceDate)}</td>
                        <td className="text-right tabular-nums">{money(i.total, i.currency)}</td>
                        <td><Badge value={i.status} /></td>
                        <td className="text-xs">{i.issues.filter((x) => !x.resolvedAt && x.severity !== 'warning').length || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
        <Card title="Processing history">
          <ol className="space-y-2 text-sm">
            {d.events.map((e) => (
              <li key={e.id} className="border-l-2 border-slate-200 pl-3">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{e.stage}</span>
                  <Badge value={e.status === 'succeeded' ? 'completed' : e.status === 'started' ? 'processing' : 'failed'} />
                  {e.attempt > 1 && <span className="text-xs text-slate-500">attempt {e.attempt}</span>}
                </div>
                {e.message && <div className="break-words text-xs text-slate-600">{e.message}</div>}
                <div className="text-xs text-slate-400">
                  {new Date(e.createdAt).toLocaleTimeString()}{e.durationMs != null && ` · ${(e.durationMs / 1000).toFixed(1)} s`}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
