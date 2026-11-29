'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge, btn, Card, Empty, ErrorBox } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import type { DocumentRow } from '@/lib/types';

const STATUSES = ['', 'queued', 'processing', 'completed', 'needs_review', 'failed'];

function Documents() {
  const params = useSearchParams();
  const router = useRouter();
  const status = params.get('status') ?? '';
  const { data, error, reload } = useApi<DocumentRow[]>(`/documents?take=200${status ? `&status=${status}` : ''}`, 3000);
  const [msg, setMsg] = useState<string | null>(null);

  const reprocess = async (id: string) => {
    await api(`/documents/${id}/reprocess`, { method: 'POST' });
    reload();
  };
  const retryFailed = async () => {
    const r = await api<{ requeued: number; skippedFileErrors: number }>('/jobs/retry-failed', { method: 'POST' });
    setMsg(`Re-queued ${r.requeued}; skipped ${r.skippedFileErrors} with unreadable files`);
    reload();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Documents</h1>
        <select aria-label="Filter by status" value={status} onChange={(e) => router.push(`/documents${e.target.value ? `?status=${e.target.value}` : ''}`)}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
          {STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace('_', ' ') : 'All statuses'}</option>)}
        </select>
        <button className={`${btn} ml-auto`} onClick={retryFailed}>Retry failed jobs</button>
      </div>
      <ErrorBox message={error} />
      {msg && <p className="text-sm text-slate-600">{msg}</p>}
      <Card>
        {!data?.length ? (
          <Empty>No documents yet. <Link className="text-blue-700 hover:underline" href="/upload">Upload some</Link>.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr><th>File</th><th>Format</th><th>Contains</th><th>Pages</th><th>Status</th><th>Error</th><th>Uploaded</th><th /></tr>
              </thead>
              <tbody>
                {data.map((d) => (
                  <tr key={d.id}>
                    <td><Link className="text-blue-700 hover:underline" href={`/documents/${d.id}`}>{d.originalName}</Link></td>
                    <td>{d.kind}</td>
                    <td>{d.detectedType ? <Badge value={d.detectedType} /> : '—'}</td>
                    <td className="tabular-nums">{d.pageCount ?? '—'}</td>
                    <td><Badge value={d.status} /></td>
                    <td className="max-w-xs truncate text-xs text-red-700" title={d.errorMessage ?? ''}>{d.errorCode ?? ''}</td>
                    <td className="whitespace-nowrap text-xs text-slate-500">{new Date(d.createdAt).toLocaleString()}</td>
                    <td>
                      {['failed', 'needs_review', 'completed'].includes(d.status) && (
                        <button className="text-xs text-blue-700 hover:underline" onClick={() => reprocess(d.id)}>Reprocess</button>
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
  return (
    <Suspense>
      <Documents />
    </Suspense>
  );
}
