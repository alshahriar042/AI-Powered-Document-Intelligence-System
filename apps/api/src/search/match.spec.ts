import { buildMatch, extractEntities, queryTerms } from './match';

const TABLE = [
  'Staff directory',
  'Name | Designation | Department | Phone Number | Office Email',
  'Arif Rahman | Director | Finance | 1711000001 | arif@example.com',
  'SK. Rahim Uddin Karim | Senior Executive | Marketing | 1716000002 | karim@example.com',
  'Nusrat Jahan | Director | HR | 1716000003 | nusrat@example.com',
].join('\n');

describe('buildMatch', () => {
  it('returns the matching table row with labelled cells and entities', () => {
    const m = buildMatch(TABLE, 'rahim')!;
    expect(m.kind).toBe('rows');
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].cells).toEqual(['SK. Rahim Uddin Karim', 'Senior Executive', 'Marketing', '1716000002', 'karim@example.com']);
    expect(m.header).toEqual(['Name', 'Designation', 'Department', 'Phone Number', 'Office Email']);
    expect(m.rows[0].entities.emails).toEqual(['karim@example.com']);
    expect(m.rows[0].entities.phones).toEqual(['1716000002']);
  });

  it('returns every equally matching row (e.g. all directors)', () => {
    const m = buildMatch(TABLE, 'director')!;
    expect(m.rows.map((r) => r.cells[0])).toEqual(['Arif Rahman', 'Nusrat Jahan']);
  });

  it('finds a row by email or phone, and prefers the row matching most terms', () => {
    expect(buildMatch(TABLE, 'karim@example.com')!.rows[0].cells[0]).toBe('SK. Rahim Uddin Karim');
    expect(buildMatch(TABLE, '1711000001')!.rows[0].cells[0]).toBe('Arif Rahman');
    expect(buildMatch(TABLE, 'director hr')!.rows.map((r) => r.cells[0])).toEqual(['Nusrat Jahan']);
  });

  it('drops an unreadable (OCR-garbled) header instead of showing wrong labels', () => {
    const garbled = TABLE.replace('Name | Designation | Department | Phone Number | Office Email', ' |  | Op 4 | - | nt Phone Number');
    expect(buildMatch(garbled, 'rahim')!.header).toBeNull();
  });

  it('returns surrounding lines for plain text', () => {
    const m = buildMatch('Dear Partner,\nOur head office moves to Gulshan Avenue.\nCall 01711-000003 for details.', 'gulshan')!;
    expect(m.kind).toBe('text');
    expect(m.context).toHaveLength(3);
    expect(m.entities.phones).toEqual(['01711-000003']);
  });

  it('returns null when nothing matches or there is no text', () => {
    expect(buildMatch(TABLE, 'zzz')).toBeNull();
    expect(buildMatch(null, 'x')).toBeNull();
  });
});

describe('extractEntities', () => {
  it('separates emails, dates, amounts and phone numbers', () => {
    const e = extractEntities('Invoice INV-1 dated 14/10/2026, total Tk 13,282.50, VAT 632.50; call +880 1711 000004, a@b.co');
    expect(e.emails).toEqual(['a@b.co']);
    expect(e.dates).toEqual(['14/10/2026']);
    expect(e.amounts).toEqual(['13,282.50', '632.50']);
    expect(e.phones).toEqual(['+880 1711 000004']);
  });
});

describe('queryTerms', () => {
  it('normalises the query', () => expect(queryTerms('"Rahim"  Karim, or')).toEqual(['rahim', 'karim']));
});
