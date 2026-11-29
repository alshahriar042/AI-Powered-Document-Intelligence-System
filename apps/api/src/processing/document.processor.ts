import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { config, DOCUMENT_QUEUE } from '../config';
import { ExtractionService } from '../extraction/extraction.service';
import { PrismaService } from '../prisma.service';
import { SearchService } from '../search/search.service';
import { ValidationService } from '../validation/validation.service';
import { ExtractorClient, FileError } from './extractor.client';

const SHEET_TEXT_MAX = 200_000;

/** Rows as plain text ("Column: value | ...") so spreadsheets are searchable like any other document. */
export function sheetText(s: { columns: string[]; rows: Record<string, string>[] }): string {
  let out = '';
  for (const row of s.rows) {
    const line = s.columns.map((c) => (row[c] ? `${c}: ${row[c]}` : '')).filter(Boolean).join(' | ');
    if (out.length + line.length > SHEET_TEXT_MAX) break;
    out += line + '\n';
  }
  return out;
}

/** Pipeline: extract (text/OCR/sheets) -> ai_extract -> validate (+duplicates, cross-checks) -> index -> status. */
@Processor(DOCUMENT_QUEUE, { concurrency: Number(process.env.WORKER_CONCURRENCY ?? 2) })
export class DocumentProcessor extends WorkerHost {
  private log = new Logger(DocumentProcessor.name);

  constructor(
    private prisma: PrismaService,
    private extractor: ExtractorClient,
    private extraction: ExtractionService,
    private validation: ValidationService,
    private search: SearchService,
  ) {
    super();
  }

  async process(job: Job<{ documentId: string }>) {
    const id = job.data.documentId;
    const attempt = job.attemptsMade + 1;
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) throw new UnrecoverableError(`document ${id} not found`);

    await this.prisma.document.update({ where: { id }, data: { status: 'processing', errorCode: null, errorMessage: null } });

    try {
      await this.stage(id, 'extract', attempt, async () => {
        // idempotent: a retry replaces what an earlier attempt stored
        await this.prisma.documentPage.deleteMany({ where: { documentId: id } });
        if (doc.kind === 'pdf' || doc.kind === 'image') return this.extractPages(id, doc.storageName, doc.kind, job);
        return this.extractSheets(id, doc.storageName, doc.kind);
      });
      await this.stage(id, 'ai_extract', attempt, async () => {
        const s = await this.extraction.extractDocument(id, doc.kind);
        const kinds = s.types.size ? [...s.types].join('+') : 'no invoice or receipt';
        return `${s.invoices} record(s) (${kinds}), ${s.skipped} non-invoice section(s), ${s.needsReview} flagged, tokens in/out ${s.inputTokens}/${s.outputTokens}`;
      });
      await this.stage(id, 'validate', attempt, () => this.validation.validateDocument(id));
      try {
        await this.stage(id, 'index', attempt, () => this.search.indexDocument(id));
      } catch {
        // semantic search for this document is missing, but its data is valid: do not fail the document
      }
      await this.validation.refreshDocumentStatus(id);
    } catch (e) {
      const err = e as Error;
      const fileError = e instanceof FileError;
      const finalAttempt = fileError || attempt >= (job.opts.attempts ?? 1);
      if (finalAttempt) {
        await this.prisma.document.update({
          where: { id },
          data: { status: 'failed', errorCode: fileError ? (e as FileError).code : 'processing_error', errorMessage: err.message },
        });
      }
      this.log.warn(`document ${id} attempt ${attempt} failed: ${err.message}`);
      throw fileError ? new UnrecoverableError(err.message) : err;
    }
  }

  private async extractPages(id: string, file: string, kind: string, job: Job) {
    const { pages = 0 } = await this.extractor.inspect(file, kind);
    await this.prisma.document.update({ where: { id }, data: { pageCount: pages } });
    const batch = kind === 'pdf' ? config.pdfBatchPages : pages;
    let ocr = 0;
    let low = 0;
    for (let from = 1; from <= pages; from += batch) {
      const to = Math.min(from + batch - 1, pages);
      const res = await this.extractor.pages(file, kind, from, to);
      await this.prisma.documentPage.createMany({
        data: res.pages.map((p) => ({
          documentId: id,
          pageNo: p.page,
          text: p.text,
          method: p.method,
          ocrConfidence: p.ocr_confidence ?? null,
          lowConfidence: p.low_confidence ?? false,
          error: p.error ?? null,
        })),
      });
      ocr += res.pages.filter((p) => p.method === 'ocr').length;
      low += res.pages.filter((p) => p.low_confidence).length;
      await job.updateProgress(Math.round((to / pages) * 100));
    }
    return `${pages} page(s), ${ocr} OCR'd, ${low} low confidence`;
  }

  private async extractSheets(id: string, file: string, kind: string) {
    const { sheets } = await this.extractor.sheets(file, kind);
    await this.prisma.documentPage.createMany({
      data: sheets.map((s) => ({ documentId: id, sheetName: s.sheet, rows: s.rows, text: sheetText(s), method: 'sheet' })),
    });
    await this.prisma.document.update({ where: { id }, data: { pageCount: sheets.length } });
    return `${sheets.length} sheet(s), ${sheets.reduce((n, s) => n + s.row_count, 0)} row(s)`;
  }

  /** Runs one pipeline stage and records it in processing_events (the processing history). */
  private async stage(documentId: string, stage: string, attempt: number, fn: () => Promise<string>) {
    const started = Date.now();
    await this.prisma.processingEvent.create({ data: { documentId, stage, status: 'started', attempt } });
    try {
      const message = await fn();
      await this.prisma.processingEvent.create({
        data: { documentId, stage, status: 'succeeded', attempt, message, durationMs: Date.now() - started },
      });
    } catch (e) {
      await this.prisma.processingEvent.create({
        data: { documentId, stage, status: 'failed', attempt, message: (e as Error).message, durationMs: Date.now() - started },
      });
      throw e;
    }
  }
}
