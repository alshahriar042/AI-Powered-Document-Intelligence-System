/** Field-by-field comparison of two extractions of the same invoice (PDF vs PDF, PDF vs Excel row). */
import { supplierKey, toCents, toleranceCents } from './keys';

export interface Comparable {
  invoiceNumber: string | null;
  invoiceDate: Date | null;
  supplier: string | null;
  currency: string | null;
  subtotal: unknown;
  tax: unknown;
  total: unknown;
}

export interface Mismatch {
  field: string;
  a: string | null;
  b: string | null;
}

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const str = (v: unknown) => (v == null ? null : String(v));

/** Only fields present on both sides are compared: a ledger without a supplier column is not a mismatch. */
export function compareInvoices(a: Comparable, b: Comparable): Mismatch[] {
  const out: Mismatch[] = [];
  const exactNo = (s: string | null) => s?.toUpperCase().replace(/[^A-Z0-9]/g, '') ?? null;
  if (a.invoiceNumber && b.invoiceNumber && exactNo(a.invoiceNumber) !== exactNo(b.invoiceNumber)) {
    out.push({ field: 'invoice_number', a: a.invoiceNumber, b: b.invoiceNumber });
  }
  if (a.invoiceDate && b.invoiceDate && iso(a.invoiceDate) !== iso(b.invoiceDate)) {
    out.push({ field: 'invoice_date', a: iso(a.invoiceDate), b: iso(b.invoiceDate) });
  }
  if (a.supplier && b.supplier && supplierKey(a.supplier) !== supplierKey(b.supplier)) {
    out.push({ field: 'supplier_name', a: a.supplier, b: b.supplier });
  }
  if (a.currency && b.currency && a.currency !== b.currency) out.push({ field: 'currency', a: a.currency, b: b.currency });
  for (const f of ['subtotal', 'tax', 'total'] as const) {
    const x = toCents(a[f]);
    const y = toCents(b[f]);
    if (x !== null && y !== null && Math.abs(x - y) > toleranceCents(x)) out.push({ field: f, a: str(a[f]), b: str(b[f]) });
  }
  return out;
}
