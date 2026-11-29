'use client';
import { ArrowLeft, ChevronRight, History, Receipt, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { PageViewer } from '@/components/page-viewer';
import { Badge, btn, Card, Empty, ErrorBox, FileIcon, LoadingRows, PageHeader, StatusIcon, timeAgo } from '@/components/ui';
import { api, day, money, useApi } from '@/lib/api';
import type { DocumentDetail, Invoice } from '@/lib/types';

const ACTIVE = ['queued', 'processing'];
const STAGES: Record<string, string> = {
  upload: 'Uploaded', extract: 'Text & OCR', ai_extract: 'AI extraction', validate: 'Validation', index: 'Search index',
};

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const doc = useApi<DocumentDetail>(`/documents/${id}`, 3000);
  const active = doc.data ? ACTIVE.includes(doc.data.status) : true;
  const invoices = useApi<Invoice[]>(`/documents/${id}/invoices`, active ? 3000 : undefined);

  if (doc.error) return <ErrorBox message={doc.error} />;
  const d = doc.data;
  if (!d) return <Card><LoadingRows /></Card>;

  const reprocess = async () => {
    await api(`/documents/${id}/reprocess`, { method: 'POST' });
    doc.reload();
  };

  // last event per stage gives the timeline
  const stages = Object.keys(STAGES).map((s) => {
    const ev = d.events.filter((e) => e.stage === s);
    const last = ev[ev.length - 1];
    return { stage: s, ev: last, attempts: ev.filter((e) => e.status === 'started').length };
  }).filter((s) => s.ev);

  return (
    <div>
      <Link href="/documents" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />Documents</Link>
      <PageHeader
        title={<><FileIcon kind={d.kind} className="h-10 w-10" /><span className="break-all">{d.originalName}</span></>}
        actions={<button className={btn} onClick={reprocess} disabled={active}><RefreshCw className="h-4 w-4" aria-hidden />Reprocess</button>}
      >
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <Badge value={d.status} />
          {d.detectedType && <Badge value={d.detectedType} />}
          <span>· {d.kind.toUpperCase()} · {(d.size / 1024).toFixed(0)} KB · {d.pageCount ?? '?'} page(s) · uploaded {timeAgo(d.createdAt)}</span>
        </div>
      </PageHeader>
      {d.errorMessage && <div className="mb-4"><ErrorBox message={`${d.errorCode}: ${d.errorMessage}`} /></div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={`Invoices & receipts (${invoices.data?.length ?? 0})`} icon={Receipt} padded={false}>
            {!invoices.data?.length ? (
              <Empty icon={Receipt} title={active ? 'Processing…' : d.detectedType === 'other' ? 'No invoice or receipt in this document' : 'No records found'}>
                {!active && (d.detectedType === 'other'
                  ? 'Its text is stored and can be found under Search → All documents.'
                  : 'Nothing could be extracted. Check the preview below; this document is in review.')}
              </Empty>
            ) : (
              <ul className="divide-y divide-slate-100">
                {invoices.data.map((i) => {
                  const open = i.issues.filter((x) => !x.resolvedAt && x.severity !== 'warning').length;
                  return (
                    <li key={i.id}>
                      <Link href={`/invoices/${i.id}`} className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-slate-50">
                        <StatusIcon status={i.status} className="h-5 w-5" />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                            {i.invoiceNumber ?? <span className="italic text-slate-400">no number</span>}
                            <Badge value={i.documentType} />
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {i.supplier ?? 'unknown supplier'} · {day(i.invoiceDate)} · {i.sheetName ? `sheet ${i.sheetName}` : `page ${i.pageFrom}${i.pageTo !== i.pageFrom ? `–${i.pageTo}` : ''}`}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums">{money(i.total, i.currency)}</p>
                          {open > 0 && <p className="text-xs font-medium text-amber-700">{open} issue{open === 1 ? '' : 's'}</p>}
                        </div>
                        <ChevronRight className="h-4 w-4 text-slate-300" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          {!active && d.status !== 'failed' && <PageViewer documentId={id} kind={d.kind} pageCount={d.pageCount} />}
        </div>

        <Card title="Processing" icon={History} className="h-fit lg:sticky lg:top-6">
          <ol className="relative space-y-5">
            {stages.map(({ stage, ev, attempts }, idx) => {
              const status = ev!.status === 'succeeded' ? 'completed' : ev!.status === 'started' ? 'processing' : 'failed';
              return (
                <li key={stage} className="relative flex gap-3">
                  {idx < stages.length - 1 && <span className="absolute left-[9px] top-6 h-full w-px bg-slate-200" aria-hidden />}
                  <span className="relative z-10 bg-white"><StatusIcon status={status} className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1 pb-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900">{STAGES[stage]}</p>
                      {ev!.durationMs != null && <span className="text-xs tabular-nums text-slate-400">{(ev!.durationMs / 1000).toFixed(1)}s</span>}
                    </div>
                    {ev!.message && <p className="break-words text-xs text-slate-500">{ev!.message}</p>}
                    {attempts > 1 && <p className="text-xs text-amber-600">attempt {attempts}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      </div>
    </div>
  );
}
