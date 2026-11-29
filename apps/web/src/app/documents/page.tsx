'use client';
import { FileStack, RefreshCw, RotateCcw, Search, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { Badge, btn, btnPrimary, Card, Empty, ErrorBox, FileIcon, input, LoadingRows, Notice, PageHeader, Segmented, timeAgo } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import type { DocumentRow } from '@/lib/types';

type Filter = '' | 'processing' | 'completed' | 'needs_review' | 'failed';
const TABS: { value: Filter; label: string }[] = [
  { value: '', label: 'All' }, { value: 'needs_review', label: 'Needs review' }, { value: 'completed', label: 'Completed' },
  { value: 'processing', label: 'In progress' }, { value: 'failed', label: 'Failed' },
];

function Documents() {
  const params = useSearchParams();
  const router = useRouter();
  const status = (params.get('status') ?? '') as Filter;
  const { data, error, reload } = useApi<DocumentRow[]>('/documents?take=200', 3000);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const counts = useMemo(() => {
    const c: Record<string, number> = { '': data?.length ?? 0 };
    for (const d of data ?? []) {
      const k = d.status === 'queued' ? 'processing' : d.status;
      c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [data]);

  const rows = (data ?? []).filter((d) =>
    (!status || d.status === status || (status === 'processing' && d.status === 'queued'))
    && (!q || d.originalName.toLowerCase().includes(q.toLowerCase())));

  const reprocess = async (id: string) => {
    await api(`/documents/${id}/reprocess`, { method: 'POST' });
    reload();
  };
  const retryFailed = async () => {
    const r = await api<{ requeued: number; skippedFileErrors: number }>('/jobs/retry-failed', { method: 'POST' });
    setMsg(`Re-queued ${r.requeued} document(s); ${r.skippedFileErrors} unreadable file(s) skipped.`);
    reload();
  };

  return (
    <div>
      <PageHeader title="Documents" description="Every uploaded file, its processing status and what was found in it."
        actions={<>
          <button className={btn} onClick={retryFailed}><RotateCcw className="h-4 w-4" aria-hidden />Retry failed</button>
          <Link href="/upload" className={btnPrimary}><Upload className="h-4 w-4" aria-hidden />Upload</Link>
        </>} />
      <ErrorBox message={error} />
      {msg && <div className="mb-4"><Notice ok>{msg}</Notice></div>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Filter by status" value={status}
          options={TABS.map((t) => ({ ...t, count: counts[t.value] ?? 0 }))}
          onChange={(v) => router.push(`/documents${v ? `?status=${v}` : ''}`)} />
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by file name" aria-label="Filter by file name" className={`${input} pl-9`} />
        </div>
      </div>

      <Card padded={false}>
        {!data ? <LoadingRows /> : !rows.length ? (
          <Empty icon={FileStack} title={data.length ? 'No documents match this filter' : 'No documents yet'}>
            {!data.length && <Link className="font-medium text-brand-600 hover:underline" href="/upload">Upload some files</Link>}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-modern">
              <thead>
                <tr><th>File</th><th>Contains</th><th>Status</th><th className="hidden md:table-cell">Uploaded</th><th className="w-12" /></tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="cursor-pointer" onClick={() => router.push(`/documents/${d.id}`)}>
                    <td>
                      <div className="flex items-center gap-3">
                        <FileIcon kind={d.kind} />
                        <div className="min-w-0">
                          <Link href={`/documents/${d.id}`} onClick={(e) => e.stopPropagation()} className="block max-w-xs truncate font-medium text-slate-900 hover:text-brand-600 sm:max-w-md">{d.originalName}</Link>
                          <p className="text-xs text-slate-500">{d.kind.toUpperCase()} · {d.pageCount ?? '—'} {['xlsx', 'xls', 'csv'].includes(d.kind) ? 'sheet(s)' : 'page(s)'} · {(d.size / 1024).toFixed(0)} KB</p>
                          {d.errorMessage && <p className="max-w-md truncate text-xs text-red-600" title={d.errorMessage}>{d.errorCode}: {d.errorMessage}</p>}
                        </div>
                      </div>
                    </td>
                    <td>{d.detectedType ? <Badge value={d.detectedType} /> : <span className="text-slate-300">—</span>}</td>
                    <td><Badge value={d.status} /></td>
                    <td className="hidden whitespace-nowrap text-slate-500 md:table-cell">{timeAgo(d.createdAt)}</td>
                    <td>
                      {['failed', 'needs_review', 'completed'].includes(d.status) && (
                        <button aria-label={`Reprocess ${d.originalName}`} title="Reprocess"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600"
                          onClick={(e) => { e.stopPropagation(); reprocess(d.id); }}>
                          <RefreshCw className="h-4 w-4" />
                        </button>
                      )}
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

export default function DocumentsPage() {
  return <Suspense><Documents /></Suspense>;
}
