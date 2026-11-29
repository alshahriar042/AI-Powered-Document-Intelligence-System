/**
 * Clean spreadsheets are mapped by column headers – no LLM needed (faster, free, exact).
 * Each data row with an invoice number or total becomes one invoice candidate.
 */
import { Extraction, FIELD_NAMES, FieldName } from './schema';

const SYNONYMS: Record<FieldName, string[]> = {
  invoice_number: ['invoice', 'invoice no', 'invoice number', 'invoice #', 'inv no', 'inv', 'bill no', 'invoice_no', 'invoice_number'],
  invoice_date: ['date', 'invoice date', 'bill date', 'invoice_date'],
  supplier_name: ['supplier', 'vendor', 'seller', 'supplier name', 'vendor name', 'supplier_name'],
  customer_name: ['customer', 'client', 'buyer', 'bill to', 'customer name', 'customer_name'],
  subtotal: ['subtotal', 'sub total', 'sub-total', 'net amount', 'net'],
  tax: ['tax', 'vat', 'tax amount', 'vat amount', 'gst'],
  total: ['total', 'grand total', 'amount', 'total amount', 'invoice total', 'gross amount'],
  currency: ['currency', 'ccy', 'cur'],
};

const key = (s: string) => s.toLowerCase().replace(/[_\s]+/g, ' ').trim();

export function mapColumns(columns: string[]): Partial<Record<FieldName, string>> {
  const map: Partial<Record<FieldName, string>> = {};
  for (const col of columns) {
    const k = key(col);
    const field = FIELD_NAMES.find((f) => !map[f] && SYNONYMS[f].some((s) => key(s) === k));
    if (field) map[field] = col;
  }
  return map;
}

/** Excel dates arrive as "2026-10-14 00:00:00"; keep ISO dates only, anything else stays null for review. */
function isoDate(v: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : null;
}

export function mapSheetRows(sheet: string, columns: string[], rows: Record<string, string>[]): { row: number; extraction: Extraction }[] {
  const map = mapColumns(columns);
  if (!map.invoice_number && !map.total) return [];
  const out: { row: number; extraction: Extraction }[] = [];
  rows.forEach((r, i) => {
    const rowNo = i + 2; // header is row 1
    if (!(map.invoice_number && r[map.invoice_number]?.trim()) && !(map.total && r[map.total]?.trim())) return;
    const ex = { document_type: 'invoice', line_items: [] } as unknown as Extraction; // ledger rows are invoices
    for (const f of FIELD_NAMES) {
      const col = map[f];
      let value = col ? (r[col] ?? '').trim() || null : null;
      if (value && f === 'invoice_date') value = isoDate(value);
      if (value && ['subtotal', 'tax', 'total'].includes(f)) value = value.replace(/,/g, '');
      if (value && f === 'currency') value = value.toUpperCase();
      ex[f] = { value, confidence: value ? 1 : 0, source_page: null, evidence: value ? `${sheet}!row ${rowNo} [${col}]` : null };
    }
    out.push({ row: rowNo, extraction: ex });
  });
  return out;
}
