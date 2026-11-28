import { Injectable } from '@nestjs/common';
import { config } from '../config';

/** Thrown when the file itself is bad (corrupted, encrypted, empty): retrying will not help. */
export class FileError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export interface ExtractedPage {
  page: number;
  text: string;
  method: string;
  ocr_confidence?: number;
  low_confidence?: boolean;
  error?: string;
}
export interface ExtractedSheet { sheet: string; columns: string[]; rows: Record<string, string>[]; row_count: number }

@Injectable()
export class ExtractorClient {
  private async call<T>(path: string, body: object, timeoutMs = 120_000): Promise<T> {
    const res = await fetch(`${config.extractorUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 422) throw new FileError(data.code ?? 'invalid', data.message ?? 'File cannot be read');
    if (!res.ok) throw new Error(`extractor ${path} ${res.status}: ${JSON.stringify(data)}`);
    return data as T;
  }

  inspect(file: string, kind: string) {
    return this.call<{ pages?: number; sheets?: string[] }>('/inspect', { file, kind });
  }

  pages(file: string, kind: string, pageFrom: number, pageTo: number) {
    return this.call<{ pages: ExtractedPage[] }>('/extract', { file, kind, page_from: pageFrom, page_to: pageTo });
  }

  sheets(file: string, kind: string) {
    return this.call<{ sheets: ExtractedSheet[] }>('/extract', { file, kind });
  }
}
