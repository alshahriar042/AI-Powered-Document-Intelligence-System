/**
 * Split a document's pages into invoice candidates. A long PDF usually holds many invoices back to back.
 * A new invoice starts on a page that shows a *different* invoice number than the current one, or
 * that says "Page 1 of N". Pages with no number (continuations) stay with the invoice before them.
 */
export interface PageText {
  pageNo: number;
  text: string;
}

export interface Segment {
  pageFrom: number;
  pageTo: number;
  text: string; // pages joined with "--- page N ---" markers so the model can cite source_page
}

// The label ("No", "Number", "#") is required and the number must contain a digit,
// so headings like "TAX INVOICE" are never mistaken for an invoice number.
const NUMBER_RE = /\b(?:invoice|inv|bill|receipt)[ \t]*(?:no\.?|number|num\.?|#)[ \t]*[:#\-]?[ \t]*([A-Z0-9\-\/]*\d[A-Z0-9\-\/]*)/i;
const FIRST_PAGE_RE = /\bpage\s*1\s*(?:of|\/)\s*\d+/i;
const MAX_SEGMENT_PAGES = 10; // a single invoice longer than this is split to keep prompts bounded

export function invoiceNumberOnPage(text: string): string | null {
  const m = NUMBER_RE.exec(text);
  return m ? m[1].toUpperCase() : null;
}

export function segmentPages(pages: PageText[]): Segment[] {
  const sorted = [...pages].filter((p) => p.text.trim()).sort((a, b) => a.pageNo - b.pageNo);
  const groups: { pages: PageText[]; number: string | null }[] = [];

  for (const page of sorted) {
    const num = invoiceNumberOnPage(page.text);
    const cur = groups[groups.length - 1];
    const startsNew =
      !cur ||
      FIRST_PAGE_RE.test(page.text) ||
      (num !== null && cur.number !== null && num !== cur.number) ||
      cur.pages.length >= MAX_SEGMENT_PAGES;
    if (startsNew) groups.push({ pages: [page], number: num });
    else {
      cur.pages.push(page);
      cur.number ??= num;
    }
  }

  return groups.map((g) => ({
    pageFrom: g.pages[0].pageNo,
    pageTo: g.pages[g.pages.length - 1].pageNo,
    text: g.pages.map((p) => `--- page ${p.pageNo} ---\n${p.text}`).join('\n'),
  }));
}
