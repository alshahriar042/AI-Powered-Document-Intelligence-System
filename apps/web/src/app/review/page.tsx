'use client';
import { AlertOctagon, AlertTriangle, ArrowRight, PartyPopper } from 'lucide-react';
import Link from 'next/link';
import { Card, Empty, ErrorBox, LoadingRows, PageHeader } from '@/components/ui';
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
    <div>
      <PageHeader title={<>Review queue {data && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-sm font-semibold text-amber-800">{data.length}</span>}</>}
        description="Records with errors or values that could not be verified. Open one to fix or accept it." />
      <ErrorBox message={error} />
      {!data ? <Card padded={false}><LoadingRows /></Card> : !data.length ? (
        <Card><Empty icon={PartyPopper} title="All caught up">Nothing needs review right now.</Empty></Card>
      ) : (
        <div className="space-y-3">
          {data.map((q) => {
            const blocking = q.issues.filter((i) => i.severity !== 'warning');
            const hasError = blocking.some((i) => i.severity === 'error');
            return (
              <Link key={q.id} href={`/invoices/${q.id}`}
                className="group flex items-start gap-4 rounded-xl border border-slate-200/80 bg-white p-4 shadow-card transition hover:border-brand-200 hover:shadow-pop">
                <span className={`rounded-lg p-2 ${hasError ? 'bg-red-50 text-red-600' : 'bg-violet-50 text-violet-600'}`}>
                  {hasError ? <AlertOctagon className="h-5 w-5" aria-hidden /> : <AlertTriangle className="h-5 w-5" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium text-slate-900">{q.invoiceNumber ?? <span className="italic text-slate-400">no number</span>}
                      <span className="ml-2 text-sm font-normal text-slate-500">{q.supplier ?? 'unknown supplier'}</span></p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">{money(q.total, q.currency)}</p>
                  </div>
                  <p className="text-xs text-slate-400">{q.document.originalName} · {q.sheetName ? `sheet ${q.sheetName}` : `page ${q.pageFrom}`}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {blocking.map((i) => (
                      <li key={i.id} title={i.message}
                        className={`max-w-full truncate rounded-md px-2 py-0.5 text-xs ${i.severity === 'error' ? 'bg-red-50 text-red-700' : 'bg-violet-50 text-violet-700'}`}>
                        {i.rule.replace(/_/g, ' ')}{i.field ? ` · ${i.field}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
                <ArrowRight className="mt-2 h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
