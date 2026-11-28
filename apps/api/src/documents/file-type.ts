/** Detect the real file type from its first bytes; the extension is only trusted for CSV (plain text). */
export type Kind = 'pdf' | 'image' | 'xlsx' | 'xls' | 'csv';

export interface Detected {
  kind: Kind;
  mime: string;
}

const startsWith = (b: Buffer, sig: number[]) => sig.every((v, i) => b[i] === v);

export function detectType(head: Buffer, originalName: string): Detected | null {
  const ext = originalName.toLowerCase().split('.').pop() ?? '';

  if (startsWith(head, [0x25, 0x50, 0x44, 0x46])) return { kind: 'pdf', mime: 'application/pdf' };
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg' };
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return { kind: 'image', mime: 'image/png' };
  if (startsWith(head, [0x49, 0x49, 0x2a, 0x00]) || startsWith(head, [0x4d, 0x4d, 0x00, 0x2a]))
    return { kind: 'image', mime: 'image/tiff' };
  // XLSX is a ZIP; only accept it when the name says xlsx (the extractor rejects other zips).
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) && ext === 'xlsx')
    return { kind: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  // Legacy OLE2 container (XLS).
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && ext === 'xls')
    return { kind: 'xls', mime: 'application/vnd.ms-excel' };
  if (ext === 'csv' && isText(head)) return { kind: 'csv', mime: 'text/csv' };
  return null;
}

function isText(b: Buffer): boolean {
  return !b.includes(0x00);
}
