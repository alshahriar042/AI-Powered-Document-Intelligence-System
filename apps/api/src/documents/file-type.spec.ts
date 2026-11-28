import { detectType } from './file-type';

const b = (...x: number[]) => Buffer.from([...x, 0, 0, 0, 0, 0, 0, 0, 0]);

describe('detectType', () => {
  it('detects by magic bytes, not extension', () => {
    expect(detectType(Buffer.from('%PDF-1.7'), 'invoice.jpg')?.kind).toBe('pdf');
    expect(detectType(b(0xff, 0xd8, 0xff, 0xe0), 'x.pdf')?.mime).toBe('image/jpeg');
    expect(detectType(b(0x89, 0x50, 0x4e, 0x47), 'x')?.mime).toBe('image/png');
    expect(detectType(b(0x49, 0x49, 0x2a, 0x00), 'scan.tif')?.mime).toBe('image/tiff');
  });

  it('accepts spreadsheets only with matching container and extension', () => {
    expect(detectType(b(0x50, 0x4b, 0x03, 0x04), 'a.xlsx')?.kind).toBe('xlsx');
    expect(detectType(b(0x50, 0x4b, 0x03, 0x04), 'a.zip')).toBeNull();
    expect(detectType(b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), 'a.xls')?.kind).toBe('xls');
  });

  it('accepts csv only when it is text', () => {
    expect(detectType(Buffer.from('a,b\n1,2'), 'a.csv')?.kind).toBe('csv');
    expect(detectType(b(0x01, 0x02), 'a.csv')).toBeNull();
  });

  it('rejects unknown files', () => {
    expect(detectType(Buffer.from('MZ'), 'virus.exe')).toBeNull();
  });
});
