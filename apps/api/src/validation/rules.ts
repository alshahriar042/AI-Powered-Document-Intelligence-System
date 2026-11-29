/** Pure business rules for one invoice. Duplicates and cross-checks need the database: see ValidationService. */
import { toCents, toleranceCents } from './keys';

export type Severity = 'error' | 'warning' | 'review';

export interface RuleIssue {
  rule: string;
  field: string | null;
  severity: Severity;
  message: string;
}

export interface InvoiceData {
  documentType?: string; // invoice (default) | receipt
  invoiceNumber: string | null;
  invoiceDate: Date | null;
  supplier: string | null;
  currency: string | null;
  subtotal: unknown; // Decimal | number | null
  tax: unknown;
  total: unknown;
  lineItems: { quantity: unknown; unitPrice: unknown; amount: unknown }[];
}

const money = (c: number) => (c / 100).toFixed(2);
const MAX_TAX_RATE = 0.3;

export function checkInvoice(inv: InvoiceData, today = new Date()): RuleIssue[] {
  const out: RuleIssue[] = [];
  const add = (rule: string, field: string | null, severity: Severity, message: string) => out.push({ rule, field, severity, message });

  // required fields (many shop receipts print no number, so it is optional for receipts)
  const required: [string, unknown][] = [
    ['invoice_date', inv.invoiceDate], ['supplier_name', inv.supplier], ['total', inv.total],
  ];
  if (inv.documentType !== 'receipt') required.unshift(['invoice_number', inv.invoiceNumber]);
  for (const [field, v] of required) if (v == null || v === '') add('required_field', field, 'error', `${field} is missing`);
  if (!inv.currency) add('missing_currency', 'currency', 'warning', 'currency is missing');

  const sub = toCents(inv.subtotal);
  const tax = toCents(inv.tax);
  const total = toCents(inv.total);

  // numeric values
  for (const [field, v] of [['subtotal', sub], ['tax', tax], ['total', total]] as const) {
    if (v !== null && !Number.isFinite(v)) add('invalid_number', field, 'error', `${field} is not a number`);
    else if (v !== null && v < 0) add('negative_amount', field, 'error', `${field} is negative`);
  }

  // subtotal + tax = total
  if (sub !== null && tax !== null && total !== null && Math.abs(sub + tax - total) > toleranceCents(total)) {
    add('total_mismatch', 'total', 'error', `subtotal ${money(sub)} + tax ${money(tax)} = ${money(sub + tax)}, but total is ${money(total)}`);
  }
  if (sub !== null && tax === null && total !== null && Math.abs(sub - total) > toleranceCents(total)) {
    add('total_mismatch', 'total', 'warning', `no tax found, but subtotal ${money(sub)} differs from total ${money(total)}`);
  }

  // line items
  const lines = inv.lineItems;
  if (lines.length) {
    const amounts = lines.map((l) => toCents(l.amount));
    if (amounts.some((a) => a === null)) {
      add('incomplete_line_items', 'line_items', 'warning', 'some line items have no amount');
    } else {
      const sum = (amounts as number[]).reduce((a, b) => a + b, 0);
      const expected = sub ?? (total !== null ? total - (tax ?? 0) : null);
      if (expected !== null && Math.abs(sum - expected) > toleranceCents(expected)) {
        add('line_items_sum_mismatch', 'subtotal', 'error', `line items add up to ${money(sum)}, but subtotal is ${money(expected)}`);
      }
    }
    lines.forEach((l, i) => {
      const q = l.quantity == null ? null : Number(l.quantity);
      const unit = toCents(l.unitPrice);
      const amt = toCents(l.amount);
      if (q !== null && unit !== null && amt !== null && Math.abs(q * unit - amt) > toleranceCents(amt)) {
        add('line_math_mismatch', `line_items[${i}]`, 'warning', `line ${i + 1}: ${q} x ${money(unit)} is not ${money(amt)}`);
      }
    });
  }

  // tax rate
  if (sub !== null && sub > 0 && tax !== null && tax / sub > MAX_TAX_RATE) {
    add('tax_rate_unusual', 'tax', 'warning', `tax is ${((tax / sub) * 100).toFixed(1)}% of subtotal`);
  }

  // date
  if (inv.invoiceDate) {
    const tomorrow = new Date(today.getTime() + 86_400_000);
    if (inv.invoiceDate > tomorrow) add('date_in_future', 'invoice_date', 'warning', 'invoice date is in the future');
    if (inv.invoiceDate < new Date('2000-01-01')) add('date_too_old', 'invoice_date', 'warning', 'invoice date is before 2000');
  }
  return out;
}
