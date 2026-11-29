/**
 * Grounding check: a value the model returned is kept only if it can be found in the source text.
 * This is what enforces "no invented values" – the prompt asks for it, the code guarantees it.
 */
import { Extraction, Field, FieldName, FIELD_NAMES, LineItem } from './schema';

export interface Flag {
  field: string;
  reason: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s ]+/g, ' ').trim();

/** All numbers written in a string, thousands separators removed (1,250.00 -> 1250). */
export function numbersIn(s: string): number[] {
  return (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, ''))).filter(Number.isFinite);
}

export function parseAmount(v: string | null): number | null {
  if (v == null) return null;
  const n = Number(v.replace(/[^\d.\-]/g, ''));
  return v.trim() && Number.isFinite(n) ? n : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Does the evidence text spell the ISO date in any common written form? */
export function dateInText(iso: string, text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = norm(text);
  for (const [a, b, c] of [...t.matchAll(/(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})/g)].map((x) => x.slice(1).map(Number))) {
    const year = (n: number) => (n < 100 ? 2000 + n : n);
    if (a > 999 && a === y && b === mo && c === d) return true; // 2026-10-14
    if (year(c) === y && ((a === d && b === mo) || (a === mo && b === d))) return true; // 14/10/2026 or 10/14/2026
  }
  const mon = MONTHS[mo - 1];
  const day = `0?${d}(st|nd|rd|th)?`;
  const named = new RegExp(`(\\b${day}[\\s\\-]+${mon}[a-z]*,?[\\s\\-]+${y})|(${mon}[a-z]*\\s+${day},?\\s+${y})`);
  return named.test(t);
}

function valueInEvidence(field: FieldName, value: string, evidence: string): boolean {
  if (['subtotal', 'tax', 'total'].includes(field)) {
    const v = parseAmount(value);
    return v !== null && numbersIn(evidence).some((n) => Math.abs(n - v) < 0.005);
  }
  if (field === 'invoice_date') return dateInText(value, evidence);
  if (field === 'currency') return true; // a code like BDT is derived from ৳/Tk; evidence presence is checked below
  return norm(evidence).includes(norm(value));
}

function checkField(field: FieldName, f: Field, source: string, flags: Flag[]): Field {
  if (f.value === null || f.value.trim() === '') return { ...f, value: null };
  const ok = !!f.evidence && norm(source).includes(norm(f.evidence)) && valueInEvidence(field, f.value, f.evidence);
  if (ok) return f;
  flags.push({ field, reason: `value "${f.value}" not found in the document text` });
  return { value: null, confidence: 0, source_page: f.source_page ?? null, evidence: f.evidence };
}

function checkLine(item: LineItem, i: number, source: string, flags: Flag[]): LineItem | null {
  const srcNumbers = numbersIn(source);
  const out = { ...item };
  for (const k of ['quantity', 'unit_price', 'amount'] as const) {
    const v = parseAmount(item[k]);
    if (item[k] != null && (v === null || !srcNumbers.some((n) => Math.abs(n - v) < 0.005))) {
      flags.push({ field: `line_items[${i}].${k}`, reason: `value "${item[k]}" not found in the document text` });
      out[k] = null;
    }
  }
  if (out.description && !norm(source).includes(norm(out.description))) {
    flags.push({ field: `line_items[${i}].description`, reason: 'description not found in the document text' });
    out.description = null;
  }
  return out.description || out.amount ? out : null;
}

export function ground(ex: Extraction, source: string): { result: Extraction; flags: Flag[] } {
  const flags: Flag[] = [];
  const result = { document_type: ex.document_type, line_items: [] } as unknown as Extraction;
  for (const f of FIELD_NAMES) result[f] = checkField(f, ex[f], source, flags);
  result.line_items = ex.line_items.map((l, i) => checkLine(l, i, source, flags)).filter((l): l is LineItem => l !== null);
  return { result, flags };
}
