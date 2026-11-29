'use client';
import {
  AlertOctagon, AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronLeft, ChevronRight, Eye, FileText, GitCompareArrows,
  History, Info, ListOrdered, Loader2, Plus, Quote, Save, Trash2, Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useMemo, useState } from 'react';
import { Badge, btn, btnPrimary, Card, ErrorBox, input, LoadingRows, Notice, PageHeader, Skeleton, timeAgo } from '@/components/ui';
import { api, ApiError, money, useApi } from '@/lib/api';
import type { FieldMeta, Issue, InvoiceDetail, LineItem } from '@/lib/types';

const FIELDS: { key: string; label: string; col: keyof InvoiceDetail; type?: string; wide?: boolean }[] = [
  { key: 'invoice_number', label: 'Number', col: 'invoiceNumber' },
  { key: 'invoice_date', label: 'Date', col: 'invoiceDate', type: 'date' },
  { key: 'supplier_name', label: 'Supplier', col: 'supplier', wide: true },
  { key: 'customer_name', label: 'Customer', col: 'customer', wide: true },
  { key: 'subtotal', label: 'Subtotal', col: 'subtotal' },
  { key: 'tax', label: 'Tax', col: 'tax' },
  { key: 'total', label: 'Total', col: 'total' },
  { key: 'currency', label: 'Currency', col: 'currency' },
];
const MONEY = new Set(['subtotal', 'tax', 'total']);

const shown = (inv: InvoiceDetail, f: (typeof FIELDS)[number]) => {
  const v = inv[f.col] as string | null;
  if (v == null) return '';
  if (f.type === 'date') return v.slice(0, 10);
  return MONEY.has(f.key) ? Number(v).toFixed(2) : v;
};

type Lines = { description: string; quantity: string; unit_price: string; amount: string }[];
const toLines = (items: LineItem[]): Lines =>
  items.map((l) => ({ description: l.description ?? '', quantity: l.quantity ?? '', unit_price: l.unitPrice ?? '', amount: l.amount ?? '' }));

const SEVERITY = {
  error: { icon: AlertOctagon, cls: 'border-red-200 bg-red-50', text: 'text-red-800', iconCls: 'text-red-500' },
  review: { icon: AlertTriangle, cls: 'border-violet-200 bg-violet-50', text: 'text-violet-900', iconCls: 'text-violet-500' },
  warning: { icon: Info, cls: 'border-amber-200 bg-amber-50', text: 'text-amber-900', iconCls: 'text-amber-500' },
};

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color = value >= 0.85 ? 'bg-emerald-500' : value >= 0.7 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <span className="flex items-center gap-1.5" title={`Model confidence ${pct}%`}>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-slate-200"><span className={`block h-full ${color}`} style={{ width: `${pct}%` }} /></span>
      <span className="text-[11px] tabular-nums text-slate-400">{pct}%</span>
    </span>
  );
}

function SourceView({ inv }: { inv: InvoiceDetail }) {
  const pages = inv.pageFrom ? Array.from({ length: (inv.pageTo ?? inv.pageFrom) - inv.pageFrom + 1 }, (_, i) => inv.pageFrom! + i) : [];
  const [idx, setIdx] = useState(0);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => setState('loading'), [idx]);

  if (!pages.length) {
    return (
      <Card title="Source" icon={Eye}>
        <div className="flex items-start gap-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
          <FileText className="mt-0.5 h-4 w-4 text-slate-400" aria-hidden />
          <div>Spreadsheet row from <Link className="font-medium text-brand-600 hover:underline" href={`/documents/${inv.documentId}`}>{inv.document.originalName}</Link>
            <p className="mt-1 font-mono text-xs text-slate-500">{(inv.fields.invoice_number as FieldMeta | undefined)?.evidence}</p></div>
        </div>
      </Card>
    );
  }
  const page = pages[idx];
  return (
    <Card title={`Source · page ${page}`} icon={Eye}
      actions={pages.length > 1 && (
        <div className="flex items-center gap-1">
          <button className="rounded-md p-1 hover:bg-slate-100 disabled:opacity-30" disabled={idx === 0} onClick={() => setIdx(idx - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
          <span className="text-xs tabular-nums text-slate-500">{idx + 1}/{pages.length}</span>
          <button className="rounded-md p-1 hover:bg-slate-100 disabled:opacity-30" disabled={idx === pages.length - 1} onClick={() => setIdx(idx + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        </div>
      )}>
      {state === 'failed' ? <p className="text-sm text-slate-500">Preview unavailable.</p> : (
        <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
          {state === 'loading' && <Skeleton className="absolute inset-0 h-full w-full" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/backend/documents/${inv.documentId}/pages/${page}/image`} alt={`Page ${page} of ${inv.document.originalName}`}
            onLoad={() => setState('ok')} onError={() => setState('failed')}
            className={`w-full transition-opacity ${state === 'ok' ? 'opacity-100' : 'min-h-[28rem] opacity-0'}`} />
        </div>
      )}
    </Card>
  );
}

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: inv, error, reload } = useApi<InvoiceDetail>(`/invoices/${id}`);
  const [form, setForm] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Lines>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!inv) return;
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, shown(inv, f)])));
    setLines(toLines(inv.lineItems));
  }, [inv]);

  const changes = useMemo(() => {
    // the form is filled by an effect after `inv` arrives: until then there is nothing to compare
    if (!inv || !(FIELDS[0].key in form)) return {};
    const out: Record<string, unknown> = {};
    for (const f of FIELDS) {
      const v = (form[f.key] ?? '').trim();
      if (v !== shown(inv, f)) out[f.key] = v === '' ? null : v;
    }
    if (JSON.stringify(lines) !== JSON.stringify(toLines(inv.lineItems))) {
      out.line_items = lines.map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.trim() === '' ? null : v.trim()])));
    }
    return out;
  }, [form, lines, inv]);

  if (error) return <ErrorBox message={error} />;
  if (!inv) return <Card><LoadingRows rows={8} /></Card>;

  const submit = async (body: Record<string, unknown>, okText: string) => {
    setSaving(true);
    setMsg(null);
    try {
      await api(`/invoices/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setMsg({ ok: true, text: okText });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError && e.status === 409 ? 'This record changed meanwhile — reloaded, please check again.' : (e as Error).message });
      if (e instanceof ApiError && e.status === 409) await reload();
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, shown(inv, f)])));
    setLines(toLines(inv.lineItems));
  };

  const open = inv.issues.filter((i) => !i.resolvedAt);
  const resolved = inv.issues.filter((i) => i.resolvedAt);
  const fieldIssues = (key: string) => open.filter((i) => i.field?.split(',').includes(key));
  const meta = (key: string) => inv.fields[key] as FieldMeta | undefined;
  const nChanges = Object.keys(changes).length;
  const lineSum = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const kind = inv.documentType === 'receipt' ? 'Receipt' : 'Invoice';
  const order: Issue['severity'][] = ['error', 'review', 'warning'];

  return (
    <div className="pb-24">
      <Link href={`/documents/${inv.documentId}`} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />{inv.document.originalName}
      </Link>
      <PageHeader title={<>{kind} {inv.invoiceNumber ?? <span className="text-slate-400">(no number)</span>}</>}
        actions={
          <label className="flex items-center gap-2 text-sm text-slate-500">
            Type
            <select aria-label="Record type" value={inv.documentType} disabled={saving}
              onChange={(e) => submit({ document_type: e.target.value }, `Saved as ${e.target.value} and re-validated`)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm shadow-sm focus:border-brand-500 focus:outline-none">
              <option value="invoice">Invoice</option>
              <option value="receipt">Receipt</option>
            </select>
          </label>
        }>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge value={inv.status} />
          <span className="text-sm font-semibold tabular-nums text-slate-700">{money(inv.total, inv.currency)}</span>
          <span className="text-sm text-slate-400">· {inv.supplier ?? 'unknown supplier'}</span>
        </div>
      </PageHeader>
      {msg && <div className="mb-4"><Notice ok={msg.ok}>{msg.text}</Notice></div>}

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          {open.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm text-emerald-800">
              <CheckCircle2 className="h-5 w-5" aria-hidden />
              <span><b>All checks passed.</b>{resolved.length > 0 && ` ${resolved.length} issue(s) were resolved by a reviewer.`}</span>
            </div>
          ) : (
            <div className="space-y-2">
              {[...open].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).map((i) => {
                const s = SEVERITY[i.severity];
                return (
                  <div key={i.id} className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${s.cls}`}>
                    <s.icon className={`mt-0.5 h-4 w-4 shrink-0 ${s.iconCls}`} aria-hidden />
                    <div className={`min-w-0 flex-1 text-sm ${s.text}`}>
                      <p className="font-medium capitalize">{i.rule.replace(/_/g, ' ')}{i.field && <span className="font-normal normal-case opacity-70"> · {i.field}</span>}</p>
                      <p className="opacity-90">{i.message}</p>
                    </div>
                    <button className="inline-flex items-center gap-1 rounded-lg bg-white/70 px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-white"
                      disabled={saving} onClick={() => submit({ resolve_issue_ids: [i.id] }, 'Issue marked as checked')}>
                      <Check className="h-3.5 w-3.5" aria-hidden />Accept
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <Card title="Extracted fields" icon={Quote}>
            <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
              {FIELDS.map((f) => {
                const m = meta(f.key);
                const flagged = fieldIssues(f.key).length > 0;
                const changed = form[f.key] !== undefined && (form[f.key] ?? '').trim() !== shown(inv, f);
                return (
                  <div key={f.key} className={f.wide ? 'sm:col-span-2' : ''}>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-600" htmlFor={f.key}>
                        {f.label}{changed && <span className="ml-1.5 rounded bg-brand-50 px-1 text-[10px] font-semibold uppercase text-brand-700">edited</span>}
                      </label>
                      {m && m.value !== null && <ConfidenceBar value={m.confidence} />}
                    </div>
                    <input id={f.key} type={f.type ?? 'text'} value={form[f.key] ?? ''} placeholder="not found"
                      inputMode={MONEY.has(f.key) ? 'decimal' : undefined}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                      className={`${input} ${MONEY.has(f.key) ? 'text-right tabular-nums' : ''} ${flagged ? 'border-red-300 ring-4 ring-red-50' : ''}`} />
                    {m?.evidence && (
                      <p className="mt-1 truncate text-xs text-slate-400" title={m.evidence}>
                        “{m.evidence}”{m.source_page ? ` · p.${m.source_page}` : ''}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title={`Line items (${lines.length})`} icon={ListOrdered} padded={false}
            actions={<button className={btn} onClick={() => setLines([...lines, { description: '', quantity: '', unit_price: '', amount: '' }])}><Plus className="h-4 w-4" aria-hidden />Add line</button>}>
            {lines.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No line items.</p> : (
              <div className="overflow-x-auto">
                <table className="table-modern">
                  <thead><tr><th>Description</th><th className="w-20">Qty</th><th className="w-32 text-right">Unit price</th><th className="w-32 text-right">Amount</th><th className="w-10" /></tr></thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i}>
                        {(['description', 'quantity', 'unit_price', 'amount'] as const).map((k) => (
                          <td key={k} className="!px-2 !py-1.5">
                            <input aria-label={`line ${i + 1} ${k}`} value={l[k]}
                              className={`${input} border-transparent shadow-none hover:border-slate-200 ${k === 'description' ? '' : 'text-right tabular-nums'}`}
                              onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                          </td>
                        ))}
                        <td className="!px-2">
                          <button aria-label={`remove line ${i + 1}`} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="flex justify-end gap-6 border-t border-slate-100 px-5 py-3 text-sm">
                  <span className="text-slate-500">Sum of lines</span>
                  <span className={`font-semibold tabular-nums ${inv.subtotal && Math.abs(lineSum - Number(inv.subtotal)) > 0.02 ? 'text-red-600' : 'text-slate-900'}`}>{money(lineSum)}</span>
                </div>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6 xl:col-span-2">
          <div className="xl:sticky xl:top-6 space-y-6">
            <SourceView inv={inv} />

            <Card title="Cross-checks" icon={GitCompareArrows}>
              {!inv.crossVerifications.length ? <p className="text-sm text-slate-500">No other source holds this {kind.toLowerCase()}.</p> : (
                <ul className="space-y-3">
                  {inv.crossVerifications.map((c) => (
                    <li key={c.id} className="rounded-lg border border-slate-100 p-3">
                      <div className="flex items-center justify-between gap-2">
                        {c.partner ? (
                          <Link className="truncate text-sm font-medium text-brand-600 hover:underline" href={`/invoices/${c.partner.id}`}>
                            {c.partner.document.originalName}{c.partner.sheetName ? ` · ${c.partner.sheetName}` : ''}
                          </Link>
                        ) : <span className="text-sm text-slate-500">No matching record</span>}
                        <Badge value={c.status} />
                      </div>
                      {c.mismatches?.map((m) => (
                        <div key={m.field} className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          <span className="font-medium text-slate-600">{m.field}</span>
                          <span className="tabular-nums text-slate-900">{c.invoiceAId === inv.id ? m.a : m.b} <span className="text-slate-400">here</span></span>
                          <span className="tabular-nums text-red-600">{c.invoiceAId === inv.id ? m.b : m.a} <span className="text-slate-400">there</span></span>
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="History" icon={History}>
              {!inv.corrections.length ? <p className="text-sm text-slate-500">No manual changes yet.</p> : (
                <ol className="space-y-3">
                  {inv.corrections.map((c) => (
                    <li key={c.id} className="text-xs">
                      <p className="text-slate-400">{timeAgo(c.createdAt)} · {c.correctedBy}</p>
                      <p className="mt-0.5 text-slate-700">
                        <b>{c.field.replace('issue:', 'accepted ').replace(/_/g, ' ')}</b>{' '}
                        {c.field === 'line_items' ? 'updated' : c.field.startsWith('issue:') ? '' : <><span className="text-slate-400 line-through">{c.oldValue ?? '∅'}</span> → {c.newValue ?? '∅'}</>}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>
        </div>
      </div>

      {/* sticky save bar appears only when something changed */}
      {nChanges > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <p className="text-sm text-slate-600"><b>{nChanges}</b> unsaved change{nChanges === 1 ? '' : 's'} · saving re-runs all checks</p>
            <div className="flex gap-2">
              <button className={btn} onClick={discard} disabled={saving}><Undo2 className="h-4 w-4" aria-hidden />Discard</button>
              <button className={btnPrimary} onClick={() => submit(changes, 'Saved and re-validated')} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}Save changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
