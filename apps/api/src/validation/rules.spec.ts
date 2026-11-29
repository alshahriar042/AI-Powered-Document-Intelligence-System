import { compareInvoices } from './compare';
import { numberKey, supplierKey } from './keys';
import { checkInvoice, InvoiceData } from './rules';

const base = (over: Partial<InvoiceData> = {}): InvoiceData => ({
  invoiceNumber: 'INV-1',
  invoiceDate: new Date('2026-10-14'),
  supplier: 'ACME Ltd',
  currency: 'BDT',
  subtotal: 1250,
  tax: 187.5,
  total: 1437.5,
  lineItems: [
    { quantity: 2, unitPrice: 150, amount: 300 },
    { quantity: 1, unitPrice: 950, amount: 950 },
  ],
  ...over,
});
const rules = (inv: InvoiceData) => checkInvoice(inv, new Date('2026-11-29')).map((i) => `${i.rule}:${i.severity}`);

describe('checkInvoice', () => {
  it('passes a consistent invoice', () => expect(rules(base())).toEqual([]));

  it('flags missing required fields as errors', () => {
    expect(rules(base({ invoiceNumber: null, supplier: null, total: null, tax: null }))).toEqual([
      'required_field:error', 'required_field:error', 'required_field:error',
    ]);
  });

  it('does not require a number on receipts, but still requires date, supplier and total', () => {
    expect(rules(base({ documentType: 'receipt', invoiceNumber: null }))).toEqual([]);
    expect(rules(base({ documentType: 'receipt', invoiceNumber: null, supplier: null }))).toEqual(['required_field:error']);
    expect(rules(base({ invoiceNumber: null }))).toEqual(['required_field:error']);
  });

  it('flags subtotal + tax != total', () => expect(rules(base({ total: 1500 }))).toContain('total_mismatch:error'));

  it('allows cent-level rounding', () => expect(rules(base({ total: 1437.51 }))).toEqual([]));

  it('flags line items that do not add up to the subtotal', () => {
    expect(rules(base({ subtotal: 1300, total: 1487.5 }))).toContain('line_items_sum_mismatch:error');
  });

  it('uses total - tax when subtotal is missing', () => {
    expect(rules(base({ subtotal: null, total: 1500 }))).toContain('line_items_sum_mismatch:error');
  });

  it('warns on wrong line math and incomplete lines', () => {
    expect(rules(base({ lineItems: [{ quantity: 3, unitPrice: 150, amount: 300 }, { quantity: 1, unitPrice: 950, amount: 950 }] })))
      .toContain('line_math_mismatch:warning');
    expect(rules(base({ lineItems: [{ quantity: 1, unitPrice: 1, amount: null }] }))).toContain('incomplete_line_items:warning');
  });

  it('flags negative amounts, unusual tax, future and old dates, missing currency', () => {
    expect(rules(base({ tax: -5, total: 1245 }))).toContain('negative_amount:error');
    expect(rules(base({ tax: 500, total: 1750 }))).toContain('tax_rate_unusual:warning');
    expect(rules(base({ invoiceDate: new Date('2027-05-01') }))).toContain('date_in_future:warning');
    expect(rules(base({ invoiceDate: new Date('1999-01-01') }))).toContain('date_too_old:warning');
    expect(rules(base({ currency: null }))).toContain('missing_currency:warning');
  });
});

describe('keys', () => {
  it('folds OCR look-alikes and punctuation in invoice numbers', () => {
    expect(numberKey('INV-F003D')).toBe(numberKey('inv fO03d'));
    expect(numberKey('INV-1I')).toBe('1NV11');
  });
  it('normalises supplier names', () => expect(supplierKey('ACME Trading Ltd.')).toBe(supplierKey('Acme Trading Limited')));
});

describe('compareInvoices', () => {
  const a = { invoiceNumber: 'INV-F003D', invoiceDate: new Date('2026-10-14'), supplier: 'ACME Ltd', currency: 'BDT', subtotal: 1250, tax: 187.5, total: 1437.5 };

  it('matches the same invoice', () => expect(compareInvoices(a, { ...a, supplier: 'Acme Limited' })).toEqual([]));

  it('reports every differing field, incl. an OCR-misread number', () => {
    const m = compareInvoices(a, { ...a, invoiceNumber: 'INV-FO03D', total: 1500 });
    expect(m.map((x) => x.field)).toEqual(['invoice_number', 'total']);
  });

  it('ignores fields missing on one side', () => {
    expect(compareInvoices(a, { ...a, supplier: null, tax: null })).toEqual([]);
  });
});
