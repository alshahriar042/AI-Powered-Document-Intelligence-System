import { dateInText, ground, numbersIn } from './grounding';
import { Extraction, Field } from './schema';
import { segmentPages } from './segment';
import { mapSheetRows } from './sheet-mapper';
import { detectedType, recordDecision, reviewReasons } from './extraction.service';
import { sheetText } from '../processing/document.processor';
import { likeContains } from '../search/search.service';

describe('likeContains', () => {
  it('matches %, _ and backslash literally', () => {
    expect(likeContains('INV_20%')).toBe('%INV\\_20\\%%');
    expect(likeContains('a\\b')).toBe('%a\\\\b%');
    expect(likeContains('plain')).toBe('%plain%');
  });
});

const f = (value: string | null, evidence: string | null, confidence = 0.95): Field => ({ value, evidence, confidence, source_page: 1 });

const SOURCE = `--- page 1 ---
ACME Trading Ltd
INVOICE  Invoice No: INV-2041
Date: 14/10/2026
Bill To: Northwind Foods
Widget A   2 x 150.00   300.00
Service fee            950.00
Subtotal: 1,250.00
VAT 15%: 187.50
Total: ৳1,437.50`;

function extraction(over: Partial<Extraction> = {}): Extraction {
  return {
    document_type: 'invoice',
    invoice_number: f('INV-2041', 'Invoice No: INV-2041'),
    invoice_date: f('2026-10-14', 'Date: 14/10/2026'),
    supplier_name: f('ACME Trading Ltd', 'ACME Trading Ltd'),
    customer_name: f('Northwind Foods', 'Bill To: Northwind Foods'),
    subtotal: f('1250.00', 'Subtotal: 1,250.00'),
    tax: f('187.50', 'VAT 15%: 187.50'),
    total: f('1437.50', 'Total: ৳1,437.50'),
    currency: f('BDT', 'Total: ৳1,437.50'),
    line_items: [
      { description: 'Widget A', quantity: '2', unit_price: '150.00', amount: '300.00', evidence: 'Widget A   2 x 150.00   300.00' },
    ],
    ...over,
  };
}

describe('grounding (no invented values)', () => {
  it('keeps values that are in the document', () => {
    const { result, flags } = ground(extraction(), SOURCE);
    expect(flags).toEqual([]);
    expect(result.total.value).toBe('1437.50');
    expect(result.line_items).toHaveLength(1);
  });

  it('nulls a value the model invented', () => {
    const { result, flags } = ground(extraction({ total: f('1500.00', 'Total: 1500.00') }), SOURCE);
    expect(result.total.value).toBeNull();
    expect(flags[0].field).toBe('total');
  });

  it('nulls a value whose evidence does not contain it', () => {
    const { result } = ground(extraction({ invoice_number: f('INV-9999', 'Invoice No: INV-2041') }), SOURCE);
    expect(result.invoice_number.value).toBeNull();
  });

  it('rejects a date that is not written in the evidence', () => {
    const { result } = ground(extraction({ invoice_date: f('2026-11-14', 'Date: 14/10/2026') }), SOURCE);
    expect(result.invoice_date.value).toBeNull();
  });

  it('drops line-item numbers that are not in the document', () => {
    const items = [{ description: 'Widget A', quantity: '3', unit_price: '150.00', amount: '450.00', evidence: null }];
    const { result, flags } = ground(extraction({ line_items: items }), SOURCE);
    expect(result.line_items[0].amount).toBeNull();
    expect(flags.map((x) => x.field)).toContain('line_items[0].quantity');
  });

  it('keeps explicit nulls without flagging', () => {
    const { flags } = ground(extraction({ customer_name: f(null, null, 0) }), SOURCE);
    expect(flags).toEqual([]);
  });

  it('parses numbers and dates in common formats', () => {
    expect(numbersIn('Total ৳1,437.50 and 20')).toEqual([1437.5, 20]);
    expect(dateInText('2026-10-14', 'Date: 14/10/2026')).toBe(true);
    expect(dateInText('2026-10-14', 'Dated October 14, 2026')).toBe(true);
    expect(dateInText('2026-10-14', '14 Oct 2026')).toBe(true);
    expect(dateInText('2026-10-14', '2026-10-14')).toBe(true);
    expect(dateInText('2026-10-14', '15/10/2026')).toBe(false);
    expect(dateInText('2026-11-02', 'Date: 02 Nov 2026')).toBe(true);
    expect(dateInText('2026-11-02', '2-Nov-2026')).toBe(true);
    expect(dateInText('2026-11-02', 'Nov 02, 2026')).toBe(true);
  });
});

describe('segmentPages', () => {
  it('splits back-to-back invoices and keeps continuation pages together', () => {
    const segs = segmentPages([
      { pageNo: 1, text: 'Invoice No: INV-1\nitems...' },
      { pageNo: 2, text: 'continued items... Total 100' },
      { pageNo: 3, text: 'Invoice No: INV-2\nTotal 200' },
      { pageNo: 4, text: 'Invoice No: INV-2 page 2' },
      { pageNo: 5, text: '' },
    ]);
    expect(segs.map((s) => [s.pageFrom, s.pageTo])).toEqual([[1, 2], [3, 4]]);
    expect(segs[0].text).toContain('--- page 2 ---');
  });

  it('does not take a "TAX INVOICE" heading as the invoice number', () => {
    const segs = segmentPages([
      { pageNo: 1, text: 'ACME\nTAX INVOICE\nInvoice No: INV-1\nTotal 5' },
      { pageNo: 2, text: 'Bengal\nTAX INVOICE\nInvoice No: INV-2\nTotal 9' },
    ]);
    expect(segs.map((s) => [s.pageFrom, s.pageTo])).toEqual([[1, 1], [2, 2]]);
  });

  it('starts a new invoice on "Page 1 of N"', () => {
    const segs = segmentPages([
      { pageNo: 1, text: 'Receipt Page 1 of 1 total 5' },
      { pageNo: 2, text: 'Receipt Page 1 of 2 total 9' },
    ]);
    expect(segs).toHaveLength(2);
  });
});

describe('mapSheetRows', () => {
  it('maps clean headers without the LLM', () => {
    const rows = mapSheetRows('Jan', ['Invoice No', 'Supplier', 'Date', 'Total', 'VAT'], [
      { 'Invoice No': 'INV-1', Supplier: 'ACME', Date: '2026-10-14 00:00:00', Total: '1,437.50', VAT: '187.50' },
      { 'Invoice No': '', Supplier: '', Date: '', Total: '', VAT: '' },
    ]);
    expect(rows).toHaveLength(1);
    const ex = rows[0].extraction;
    expect(ex.invoice_number.value).toBe('INV-1');
    expect(ex.invoice_date.value).toBe('2026-10-14');
    expect(ex.total.value).toBe('1437.50');
    expect(ex.customer_name.value).toBeNull();
    expect(ex.total.evidence).toBe('Jan!row 2 [Total]');
  });

  it('skips sheets that are not invoice tables', () => {
    expect(mapSheetRows('Notes', ['Name', 'Comment'], [{ Name: 'x', Comment: 'y' }])).toEqual([]);
  });
});

describe('document type', () => {
  const empty = (over: Partial<Extraction> = {}) =>
    extraction({
      document_type: 'other', invoice_number: f(null, null, 0), supplier_name: f(null, null, 0), total: f(null, null, 0),
      invoice_date: f(null, null, 0), customer_name: f(null, null, 0), subtotal: f(null, null, 0), tax: f(null, null, 0),
      currency: f(null, null, 0), line_items: [], ...over,
    });

  it('skips a section classified "other" with no invoice values (no empty records)', () => {
    expect(recordDecision(empty(), 'Dear partner, our office moves')).toEqual({ save: false });
  });

  it('a letterhead name alone does not turn "other" into an invoice', () => {
    expect(recordDecision(empty({ supplier_name: f('ACME Ltd', 'ACME Ltd') }), 'ACME Ltd\nDear partner')).toEqual({ save: false });
  });

  it('keeps an "other" section that still has a number or total, and marks it for review', () => {
    expect(recordDecision(empty({ total: f('100.00', 'Total 100.00') }), 'Bill Total 100.00'))
      .toEqual({ save: true, type: 'invoice', reclassified: true });
    const r = reviewReasons(empty(), [{ field: 'document_type', reason: 'x' }], false).map((x) => x.rule);
    expect(r).toEqual(['uncertain_document_type']);
  });

  it('a kept "other" section that reads like a receipt is saved as a receipt (no number required)', () => {
    expect(recordDecision(empty({ total: f('703.50', 'TOTAL PAID: Tk 703.50') }), 'CASH RECEIPT\nTOTAL PAID: Tk 703.50'))
      .toEqual({ save: true, type: 'receipt', reclassified: true });
  });

  it('keeps invoices and receipts as their type', () => {
    expect(recordDecision(extraction(), SOURCE)).toEqual({ save: true, type: 'invoice', reclassified: false });
    expect(recordDecision(extraction({ document_type: 'receipt' }), SOURCE)).toEqual({ save: true, type: 'receipt', reclassified: false });
  });

  it('derives the document type; "other" only when the model classified sections as other', () => {
    expect(detectedType(new Set(), 2)).toBe('other');
    expect(detectedType(new Set(), 0)).toBeNull(); // no text / no mappable rows -> review, not completed
    expect(detectedType(new Set(['receipt']), 0)).toBe('receipt');
    expect(detectedType(new Set(['invoice', 'receipt']), 1)).toBe('mixed');
  });

  it('grounding keeps the document type', () => {
    expect(ground(extraction({ document_type: 'receipt' }), SOURCE).result.document_type).toBe('receipt');
  });

  it('renders sheet rows as searchable text', () => {
    expect(sheetText({ columns: ['Invoice', 'Total'], rows: [{ Invoice: 'INV-1', Total: '100' }, { Invoice: '', Total: '5' }] }))
      .toBe('Invoice: INV-1 | Total: 100\nTotal: 5\n');
  });
});

describe('reviewReasons', () => {
  it('flags low confidence key fields, ungrounded values and low OCR', () => {
    const ex = extraction({ total: f('1437.50', 'Total: ৳1,437.50', 0.4) });
    const r = reviewReasons(ex, [{ field: 'tax', reason: 'x' }], true).map((x) => x.rule);
    expect(r).toEqual(['ungrounded_value', 'low_confidence', 'low_ocr_confidence']);
    expect(reviewReasons(extraction(), [], false)).toEqual([]);
  });
});
