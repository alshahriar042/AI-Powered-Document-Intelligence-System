'use client';
import Link from 'next/link';
import { use, useEffect, useMemo, useState } from 'react';
import { Badge, btn, btnPrimary, Card, ErrorBox, input } from '@/components/ui';
import { api, ApiError, money, useApi } from '@/lib/api';
import type { FieldMeta, InvoiceDetail, LineItem } from '@/lib/types';

const FIELDS: { key: string; label: string; col: keyof InvoiceDetail; type?: string }[] = [
  { key: 'invoice_number', label: 'Invoice number', col: 'invoiceNumber' },
  { key: 'invoice_date', label: 'Invoice date', col: 'invoiceDate', type: 'date' },
  { key: 'supplier_name', label: 'Supplier', col: 'supplier' },
  { key: 'customer_name', label: 'Customer', col: 'customer' },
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

function SourceView({ inv }: { inv: InvoiceDetail }) {
  const pages = inv.pageFrom ? Array.from({ length: (inv.pageTo ?? inv.pageFrom) - inv.pageFrom + 1 }, (_, i) => inv.pageFrom! + i) : [];
  const [page, setPage] = useState(pages[0]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [page]);

  if (!pages.length) {
    return (
      <Card title="Source">
        <p className="text-sm text-slate-600">Spreadsheet row from <b>{inv.document.originalName}</b> (sheet {inv.sheetName}).</p>
        <p className="mt-2 text-xs text-slate-500">{(inv.fields.invoice_number as FieldMeta | undefined)?.evidence}</p>
      </Card>
    );
  }
  return (
    <Card
      title={`Source — page ${page}`}
      actions={pages.length > 1 && (
        <div className="flex gap-1">
          {pages.map((p) => (
            <button key={p} onClick={() => setPage(p)} className={`rounded px-2 text-xs ${p === page ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}>{p}</button>
          ))}
        </div>
      )}
    >
      {failed ? (
        <p className="text-sm text-slate-500">Preview unavailable.</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/backend/documents/${inv.documentId}/pages/${page}/image`} alt={`Page ${page} of ${inv.document.originalName}`}
          onError={() => setFailed(true)} className="w-full rounded border border-slate-200" />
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
  if (!inv) return <p className="text-slate-500">Loading…</p>;

  const submit = async (body: Record<string, unknown>, okText: string) => {
    setSaving(true);
    setMsg(null);
    try {
      await api(`/invoices/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setMsg({ ok: true, text: okText });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError && e.status === 409 ? 'This invoice changed meanwhile — reloaded, please check again.' : (e as Error).message });
      if (e instanceof ApiError && e.status === 409) await reload();
    } finally {
      setSaving(false);
    }
  };

  const open = inv.issues.filter((i) => !i.resolvedAt);
  const resolved = inv.issues.filter((i) => i.resolvedAt);
  const fieldIssues = (key: string) => open.filter((i) => i.field?.split(',').includes(key));
  const meta = (key: string) => inv.fields[key] as FieldMeta | undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{inv.documentType === 'receipt' ? 'Receipt' : 'Invoice'} {inv.invoiceNumber ?? '(no number)'}</h1>
        <Badge value={inv.status} />
        <label className="flex items-center gap-1 text-xs text-slate-500">
          Type
          <select aria-label="Record type" value={inv.documentType} disabled={saving}
            onChange={(e) => submit({ document_type: e.target.value }, `Saved as ${e.target.value} and re-validated`)}
            className="rounded border border-slate-300 px-1 py-0.5 text-xs">
            <option value="invoice">invoice</option>
            <option value="receipt">receipt</option>
          </select>
        </label>
        <Link className="text-sm text-blue-700 hover:underline" href={`/documents/${inv.documentId}`}>{inv.document.originalName}</Link>
      </div>
      {msg && <div role="status" className={`rounded px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title="Issues">
            {!open.length ? <p className="text-sm text-emerald-700">No open issues.</p> : (
              <ul className="space-y-2">
                {open.map((i) => (
                  <li key={i.id} className="flex items-start gap-2 text-sm">
                    <Badge value={i.severity} />
                    <div className="flex-1">
                      <div className="font-medium">{i.rule.replace(/_/g, ' ')}{i.field && <span className="text-slate-500"> · {i.field}</span>}</div>
                      <div className="text-slate-600">{i.message}</div>
                    </div>
                    <button className="text-xs text-blue-700 hover:underline" disabled={saving}
                      onClick={() => submit({ resolve_issue_ids: [i.id] }, 'Issue marked as checked')}>Accept</button>
                  </li>
                ))}
              </ul>
            )}
            {resolved.length > 0 && <p className="mt-2 text-xs text-slate-500">{resolved.length} resolved issue(s)</p>}
          </Card>

          <Card title="Extracted fields" actions={
            <button className={btnPrimary} disabled={saving || !Object.keys(changes).length}
              onClick={() => submit(changes, 'Saved and re-validated')}>
              {saving ? 'Saving…' : `Save ${Object.keys(changes).length || ''} change(s)`}
            </button>
          }>
            <div className="space-y-3">
              {FIELDS.map((f) => {
                const m = meta(f.key);
                const issues = fieldIssues(f.key);
                return (
                  <div key={f.key}>
                    <label className="flex items-center justify-between text-xs font-medium text-slate-600" htmlFor={f.key}>
                      {f.label}
                      {m && <span className={m.confidence < 0.7 ? 'text-amber-700' : 'text-slate-400'}>confidence {(m.confidence * 100).toFixed(0)}%</span>}
                    </label>
                    <input id={f.key} type={f.type ?? 'text'} value={form[f.key] ?? ''} placeholder="not found"
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                      className={`${input} ${issues.length ? 'border-red-400' : ''}`} />
                    {m?.evidence && <p className="mt-0.5 truncate text-xs text-slate-500" title={m.evidence}>“{m.evidence}”{m.source_page ? ` · p.${m.source_page}` : ''}</p>}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title="Line items" actions={
            <button className={btn} onClick={() => setLines([...lines, { description: '', quantity: '', unit_price: '', amount: '' }])}>Add line</button>
          }>
            <div className="overflow-x-auto">
              <table>
                <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th><th /></tr></thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      {(['description', 'quantity', 'unit_price', 'amount'] as const).map((k) => (
                        <td key={k}>
                          <input aria-label={`line ${i + 1} ${k}`} className={input} value={l[k]}
                            onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                        </td>
                      ))}
                      <td><button aria-label={`remove line ${i + 1}`} className="text-xs text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {lines.length > 0 && (
                <p className="mt-2 text-right text-xs text-slate-500">
                  Sum of lines: {money(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))}
                </p>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <SourceView inv={inv} />

          <Card title="Cross-checks">
            {!inv.crossVerifications.length ? <p className="text-sm text-slate-500">No other source for this invoice.</p> : (
              <ul className="space-y-2 text-sm">
                {inv.crossVerifications.map((c) => (
                  <li key={c.id}>
                    <Badge value={c.status} />{' '}
                    {c.partner ? (
                      <Link className="text-blue-700 hover:underline" href={`/invoices/${c.partner.id}`}>
                        {c.partner.document.originalName}{c.partner.sheetName ? ` (sheet ${c.partner.sheetName})` : ''}
                      </Link>
                    ) : 'no matching record in the other source'}
                    {c.mismatches?.map((m) => (
                      <div key={m.field} className="ml-4 text-xs text-red-700">
                        {m.field}: {c.invoiceAId === inv.id ? `${m.a} here vs ${m.b}` : `${m.b} here vs ${m.a}`}
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Correction history">
            {!inv.corrections.length ? <p className="text-sm text-slate-500">No manual changes.</p> : (
              <ul className="space-y-1 text-xs">
                {inv.corrections.map((c) => (
                  <li key={c.id}>
                    <span className="text-slate-400">{new Date(c.createdAt).toLocaleString()}</span> {c.correctedBy}:{' '}
                    <b>{c.field}</b> {c.field === 'line_items' ? 'updated' : <>“{c.oldValue ?? '∅'}” → “{c.newValue ?? '∅'}”</>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
