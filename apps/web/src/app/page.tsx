'use client';
import Link from 'next/link';
import { Card, ErrorBox } from '@/components/ui';
import { useApi } from '@/lib/api';

interface Stats {
  documents: Record<string, number>;
  invoices: Record<string, number>;
  successRate: number | null;
  failureRate: number | null;
  avgProcessingMs: number | null;
  avgProcessingMsPerPage: number | null;
}

const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const secs = (ms: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

function Tile({ label, value, href }: { label: string; value: string | number; href?: string }) {
  const body = (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
  return href ? <Link href={href} className="block hover:opacity-80">{body}</Link> : body;
}

export default function Dashboard() {
  const { data, error } = useApi<Stats>('/stats', 5000);
  const d = data?.documents ?? {};
  const inv = data?.invoices ?? {};
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <ErrorBox message={error} />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Documents" value={sum(d)} href="/documents" />
        <Tile label="In progress" value={(d.queued ?? 0) + (d.processing ?? 0)} href="/documents?status=processing" />
        <Tile label="Failed" value={d.failed ?? 0} href="/documents?status=failed" />
        <Tile label="Invoices to review" value={inv.needs_review ?? 0} href="/review" />
        <Tile label="Invoices extracted" value={sum(inv)} />
        <Tile label="Success rate" value={pct(data?.successRate ?? null)} />
        <Tile label="Failure rate" value={pct(data?.failureRate ?? null)} />
        <Tile label="Avg time / document" value={secs(data?.avgProcessingMs ?? null)} />
      </div>
      <Card title="Document status">
        <div className="flex flex-wrap gap-6 text-sm">
          {Object.entries(d).map(([k, v]) => (
            <Link key={k} href={`/documents?status=${k}`} className="hover:underline">{k.replace('_', ' ')}: <b>{v}</b></Link>
          ))}
        </div>
      </Card>
    </div>
  );
}
