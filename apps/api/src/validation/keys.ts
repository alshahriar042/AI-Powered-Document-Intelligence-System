/**
 * Matching keys. Invoice numbers are folded so OCR confusions (O/0, I/l/1) and punctuation do not hide
 * a duplicate or a cross-check partner. The exact numbers are still compared and reported.
 */
export function numberKey(n: string | null | undefined): string | null {
  if (!n) return null;
  const k = n.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return k || null;
}

const SUFFIX = /\b(ltd|limited|inc|llc|plc|co|company|corp|corporation|pvt|private)\b/g;

export function supplierKey(s: string | null | undefined): string | null {
  if (!s) return null;
  const k = s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  return k || null;
}

export const toCents = (v: unknown): number | null => (v == null ? null : Math.round(Number(v) * 100));

/** Allowed rounding difference: 2 cents plus 0.05% (per-line rounding on long invoices). */
export const toleranceCents = (expectedCents: number) => 2 + Math.abs(expectedCents) * 0.0005;
