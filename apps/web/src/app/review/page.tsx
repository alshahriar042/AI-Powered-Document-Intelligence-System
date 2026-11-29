'use client';
import Link from 'next/link';
import { Badge, Card, Empty, ErrorBox } from '@/components/ui';
import { money, useApi } from '@/lib/api';
import type { Issue } from '@/lib/types';

interface QueueItem {
  id: string;
  invoiceNumber: string | null;
  supplier: string | null;
  total: string | null;
  currency: string | null;
  pageFrom: number | null;
  sheetName: string | null;
  document: { id: string; originalName: string };
  issues: Issue[];
}

export default function ReviewPage() {
  const { data, error } = useApi<QueueItem[]>('/review-queue?take=200', 10000);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Review queue {data && <span className="text-slate-400">({data.length})</span>}</h1>
      <ErrorBox message={error} />
      <Card>
        {!data?.length ? <Empty>Nothing to review.</Empty> : (
          <div className="overflow-x-auto">
            <table>
              <thead><tr><th>Invoice</th><th>Document</th><th>Supplier</th><th className="text-right">Total</th><th>Why</th></tr></thead>
              <tbody>
                {data.map((q) => (
                  <tr key={q.id}>
                    <td><Link className="font-medium text-blue-700 hover:underline" href={`/invoices/${q.id}`}>{q.invoiceNumber ?? '(no number)'}</Link></td>
                    <td className="text-xs">{q.document.originalName}<div className="text-slate-400">{q.sheetName ? `sheet ${q.sheetName}` : `p. ${q.pageFrom}`}</div></td>
                    <td>{q.supplier ?? '—'}</td>
                    <td className="text-right tabular-nums">{money(q.total, q.currency)}</td>
                    <td className="space-y-1">
                      {q.issues.filter((i) => i.severity !== 'warning').map((i) => (
                        <div key={i.id} className="flex items-start gap-2 text-xs"><Badge value={i.severity} /><span>{i.message}</span></div>
                      ))}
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
