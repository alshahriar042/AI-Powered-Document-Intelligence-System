'use client';
import {
  ArrowRight, CheckCircle2, Clock, FileStack, Gauge, Receipt, ShieldCheck, Timer, Upload, XCircle, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, btnPrimary, Card, Empty, ErrorBox, FileIcon, PageHeader, Skeleton, timeAgo } from '@/components/ui';
import { useApi } from '@/lib/api';
import type { DocumentRow } from '@/lib/types';

interface Stats {
  documents: Record<string, number>;
  invoices: Record<string, number>;
  successRate: number | null;
  failureRate: number | null;
  avgProcessingMs: number | null;
  avgProcessingMsPerPage: number | null;
}

const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const secs = (ms: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`);
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

function Stat({ label, value, icon: Icon, tone, href, hint }: {
  label: string; value: string | number; icon: LucideIcon; tone: string; href?: string; hint?: string;
}) {
  const body = (
    <div className="group h-full rounded-xl border border-slate-200/80 bg-white p-5 shadow-card transition hover:shadow-pop">
      <div className="flex items-start justify-between">
        <span className="text-sm font-medium text-slate-500">{label}</span>
        <span className={`rounded-lg p-2 ${tone}`}><Icon className="h-4 w-4" aria-hidden /></span>
      </div>
      <div className="mt-3 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

const BAR: [string, string][] = [
  ['completed', 'bg-emerald-500'], ['needs_review', 'bg-amber-500'], ['processing', 'bg-blue-500'],
  ['queued', 'bg-slate-400'], ['failed', 'bg-red-500'],
];

export default function Dashboard() {
  const { data, error } = useApi<Stats>('/stats', 5000);
  const recent = useApi<DocumentRow[]>('/documents?take=6', 5000);
  const d = data?.documents ?? {};
  const inv = data?.invoices ?? {};
  const total = sum(d);

  return (
    <div>
      <PageHeader title="Dashboard" description="Processing health and what needs your attention."
        actions={<Link href="/upload" className={btnPrimary}><Upload className="h-4 w-4" aria-hidden />Upload documents</Link>} />
      <ErrorBox message={error} />

      {(inv.needs_review ?? 0) > 0 && (
        <Link href="/review" className="mb-6 flex items-center gap-4 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-white p-4 transition hover:shadow-card">
          <span className="rounded-lg bg-amber-100 p-2.5"><ShieldCheck className="h-5 w-5 text-amber-700" aria-hidden /></span>
          <div className="flex-1">
            <p className="font-medium text-slate-900">{inv.needs_review} record{inv.needs_review === 1 ? '' : 's'} waiting for review</p>
            <p className="text-sm text-slate-600">Unverified values, totals that do not add up, duplicates or mismatches with a ledger.</p>
          </div>
          <ArrowRight className="h-5 w-5 text-amber-700" aria-hidden />
        </Link>
      )}

      {!data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-32 w-full rounded-xl" />)}</div>
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Documents" value={total} icon={FileStack} tone="bg-brand-50 text-brand-600" href="/documents" />
          <Stat label="Records extracted" value={sum(inv)} icon={Receipt} tone="bg-sky-50 text-sky-600" hint="invoices & receipts" />
          <Stat label="To review" value={inv.needs_review ?? 0} icon={ShieldCheck} tone="bg-amber-50 text-amber-600" href="/review" />
          <Stat label="In progress" value={(d.queued ?? 0) + (d.processing ?? 0)} icon={Clock} tone="bg-blue-50 text-blue-600" href="/documents?status=processing" />
          <Stat label="Success rate" value={pct(data.successRate)} icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" />
          <Stat label="Failure rate" value={pct(data.failureRate)} icon={XCircle} tone="bg-red-50 text-red-600" href="/documents?status=failed" />
          <Stat label="Avg. per document" value={secs(data.avgProcessingMs)} icon={Timer} tone="bg-violet-50 text-violet-600" />
          <Stat label="Avg. per page" value={secs(data.avgProcessingMsPerPage)} icon={Gauge} tone="bg-slate-100 text-slate-600" />
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Document status" className="lg:col-span-1">
          {total === 0 ? <p className="text-sm text-slate-500">No documents yet.</p> : (
            <>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                {BAR.map(([k, c]) => (d[k] ? <div key={k} className={c} style={{ width: `${(d[k] / total) * 100}%` }} /> : null))}
              </div>
              <ul className="mt-4 space-y-2">
                {BAR.filter(([k]) => d[k]).map(([k, c]) => (
                  <li key={k}>
                    <Link href={`/documents?status=${k}`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                      <span className="flex items-center gap-2 capitalize text-slate-600"><span className={`h-2 w-2 rounded-full ${c}`} />{k.replace('_', ' ')}</span>
                      <span className="font-medium tabular-nums">{d[k]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card title="Recent documents" className="lg:col-span-2" padded={false}
          actions={<Link href="/documents" className="text-sm font-medium text-brand-600 hover:text-brand-700">View all</Link>}>
          {!recent.data?.length ? (
            <Empty icon={Upload} title="Nothing uploaded yet">
              <Link href="/upload" className="font-medium text-brand-600 hover:underline">Upload your first documents</Link>
            </Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.data.map((doc) => (
                <li key={doc.id}>
                  <Link href={`/documents/${doc.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50">
                    <FileIcon kind={doc.kind} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{doc.originalName}</p>
                      <p className="text-xs text-slate-500">{timeAgo(doc.createdAt)} · {doc.pageCount ?? '—'} page(s)</p>
                    </div>
                    {doc.detectedType && <span className="hidden sm:inline"><Badge value={doc.detectedType} /></span>}
                    <Badge value={doc.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
