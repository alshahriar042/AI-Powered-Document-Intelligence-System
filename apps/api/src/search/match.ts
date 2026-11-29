/**
 * Turns a matching page into an organised hit: the lines (or table rows) that match the query best, their cells with
 * column names when the table header is readable, and the emails / phone numbers / amounts / dates in them.
 * OCR'd ruled tables store one row per line as "cell | cell | cell" (see services/extractor/app/ocr.py).
 */
export interface Entities {
  emails: string[];
  phones: string[];
  amounts: string[];
  dates: string[];
}

export interface MatchRow {
  cells: string[];
  entities: Entities;
}

export interface Match {
  kind: 'rows' | 'text';
  header: string[] | null; // column names, only when the header row looks like real labels
  rows: MatchRow[]; // table rows matching best (kind = rows)
  context: string[]; // the matching line with its neighbours (kind = text)
  entities: Entities; // for kind = text
  more: number; // further equally good rows not returned
}

const CELL_SEP = ' | ';
const MAX_ROWS = 10;

export function queryTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().replace(/["()]/g, ' ').split(/\s+/).map((t) => t.replace(/^[^\w@]+|[^\w@]+$/g, '')))]
    .filter((t) => t.length >= 2 && !['or', 'and', 'the'].includes(t));
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const DATE = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g;
const AMOUNT = /\b\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?\b|\b\d+\.\d{2}\b/g;

export function extractEntities(text: string): Entities {
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()))];
  const emails = uniq(text.match(EMAIL) ?? []);
  let rest = text.replace(EMAIL, ' ');
  const dates = uniq(rest.match(DATE) ?? []);
  rest = rest.replace(DATE, ' ');
  const amounts = uniq(rest.match(AMOUNT) ?? []);
  rest = rest.replace(AMOUNT, ' ');
  const phones = uniq((rest.match(/\+?\d[\d\s-]{8,16}\d/g) ?? []).filter((p) => {
    const digits = p.replace(/\D/g, '').length;
    return digits >= 10 && digits <= 14;
  }));
  return { emails, phones, amounts, dates };
}

/** A header row is used only when it reads like column labels: words, no digits, one per cell. */
function readableHeader(line: string, cellCount: number): string[] | null {
  const cells = line.split(CELL_SEP).map((c) => c.trim());
  if (cells.length !== cellCount) return null;
  if (cells.filter(Boolean).length < Math.ceil(cellCount * 0.6)) return null;
  const label = (c: string) => !c || (/^[A-Za-z][A-Za-z &./()-]{1,39}$/.test(c) && (c.match(/[A-Za-z]/g) ?? []).length >= 3);
  return cells.every(label) ? cells : null;
}

export function buildMatch(text: string | null, q: string): Match | null {
  if (!text) return null;
  const terms = queryTerms(q);
  if (!terms.length) return null;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const scores = lines.map((l) => terms.filter((t) => l.toLowerCase().includes(t)).length);
  const top = Math.max(0, ...scores);
  if (top === 0) return null;
  const best = scores.flatMap((s, i) => (s === top ? [i] : []));

  const tableRows = best.filter((i) => lines[i].includes(CELL_SEP));
  if (tableRows.length) {
    const rows = tableRows.slice(0, MAX_ROWS).map((i) => ({
      cells: lines[i].split(CELL_SEP).map((c) => c.trim()),
      entities: extractEntities(lines[i]),
    }));
    let first = tableRows[0];
    while (first > 0 && lines[first - 1].includes(CELL_SEP)) first--;
    const header = first < tableRows[0] ? readableHeader(lines[first], rows[0].cells.length) : null;
    return { kind: 'rows', header, rows, context: [], entities: extractEntities(''), more: tableRows.length - rows.length };
  }
  const i = best[0];
  const context = lines.slice(Math.max(0, i - 1), i + 2);
  return { kind: 'text', header: null, rows: [], context, entities: extractEntities(context.join('\n')), more: best.length - 1 };
}
