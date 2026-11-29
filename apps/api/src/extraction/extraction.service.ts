import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { numberKey } from '../validation/keys';
import { GeminiClient } from './gemini.client';
import { Flag, ground, parseAmount } from './grounding';
import { SYSTEM_PROMPT, userPrompt } from './prompt';
import { Extraction, extractionJsonSchema, extractionSchema } from './schema';
import { segmentPages } from './segment';
import { mapSheetRows } from './sheet-mapper';

const KEY_FIELDS = ['invoice_number', 'invoice_date', 'supplier_name', 'total'] as const;
const MIN_FIELD_CONFIDENCE = 0.7;
const PARALLEL_CALLS = 4;

export interface ExtractionSummary {
  invoices: number;
  needsReview: number;
  skipped: number; // segments classified as not an invoice/receipt
  types: Set<string>;
  inputTokens: number;
  outputTokens: number;
}

export type RecordDecision = { save: false } | { save: true; type: 'invoice' | 'receipt'; reclassified: boolean };

/**
 * Whether a (grounded) extraction becomes an invoice/receipt record. "other" is only trusted when no key value was
 * found: if the model calls a page "other" but an invoice number, supplier or total is in the text, the record is
 * kept and sent to review, so a misclassification can never silently drop an invoice.
 */
export function recordDecision(ex: Extraction): RecordDecision {
  if (ex.document_type !== 'other') return { save: true, type: ex.document_type, reclassified: false };
  const found = [ex.invoice_number, ex.supplier_name, ex.total].some((f) => f.value !== null);
  return found ? { save: true, type: 'invoice', reclassified: true } : { save: false };
}

/** Document-level type from the records found in it. */
export function detectedType(types: Set<string>): string {
  if (!types.size) return 'other';
  return types.size === 1 ? [...types][0] : 'mixed';
}

@Injectable()
export class ExtractionService {
  private log = new Logger(ExtractionService.name);

  constructor(private prisma: PrismaService, private llm: GeminiClient) {}

  /**
   * Resumable: invoices already saved by an earlier attempt are kept and their segments skipped, so a
   * retry after an LLM outage does not redo (or re-pay for) a large PDF. Reprocess clears them first.
   */
  async extractDocument(documentId: string, kind: string): Promise<ExtractionSummary> {
    const pages = await this.prisma.documentPage.findMany({ where: { documentId } });
    const sum: ExtractionSummary = { invoices: 0, needsReview: 0, skipped: 0, types: new Set(), inputTokens: 0, outputTokens: 0 };

    if (['xlsx', 'xls', 'csv'].includes(kind)) {
      await this.prisma.invoice.deleteMany({ where: { documentId } }); // cheap, no LLM: just redo
      for (const p of pages) {
        const rows = (p.rows ?? []) as Record<string, string>[];
        const columns = rows.length ? Object.keys(rows[0]) : [];
        for (const { extraction } of mapSheetRows(p.sheetName ?? 'sheet', columns, rows)) {
          await this.save(documentId, { sheetName: p.sheetName }, extraction, 'invoice', [], false, sum);
        }
      }
      await this.setDetectedType(documentId, sum);
      return sum;
    }

    const lowConfidencePages = new Set(pages.filter((p) => p.lowConfidence).map((p) => p.pageNo));
    const done = await this.prisma.invoice.findMany({
      where: { documentId },
      select: { pageFrom: true, status: true, documentType: true },
    });
    const donePages = new Set(done.map((d) => d.pageFrom));
    sum.invoices = done.length;
    sum.needsReview = done.filter((d) => d.status === 'needs_review').length;
    for (const d of done) sum.types.add(d.documentType);
    const segments = segmentPages(pages.map((p) => ({ pageNo: p.pageNo ?? 0, text: p.text ?? '' }))).filter(
      (s) => !donePages.has(s.pageFrom),
    );

    // bounded parallelism: big PDFs have many invoices, but we must not flood the LLM API
    for (let i = 0; i < segments.length; i += PARALLEL_CALLS) {
      await Promise.all(
        segments.slice(i, i + PARALLEL_CALLS).map(async (seg) => {
          const ex = await this.callModel(seg.text, sum);
          const { result, flags } = ground(ex, seg.text);
          const decision = recordDecision(result);
          if (!decision.save) {
            sum.skipped++;
            return;
          }
          let lowOcr = false;
          for (let n = seg.pageFrom; n <= seg.pageTo; n++) if (lowConfidencePages.has(n)) lowOcr = true;
          const extra = decision.reclassified
            ? [{ field: 'document_type', reason: 'classified as not an invoice, but invoice values were found' }]
            : [];
          await this.save(documentId, { pageFrom: seg.pageFrom, pageTo: seg.pageTo }, result, decision.type, [...flags, ...extra], lowOcr, sum);
        }),
      );
    }
    await this.setDetectedType(documentId, sum);
    return sum;
  }

  private async setDetectedType(documentId: string, sum: ExtractionSummary) {
    await this.prisma.document.update({ where: { id: documentId }, data: { detectedType: detectedType(sum.types) } });
  }

  /** One retry when the model output does not match the schema. */
  private async callModel(text: string, sum: ExtractionSummary): Promise<Extraction> {
    let lastError = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await this.llm.generateJson(SYSTEM_PROMPT, userPrompt(text), extractionJsonSchema);
      sum.inputTokens += res.inputTokens;
      sum.outputTokens += res.outputTokens;
      const parsed = extractionSchema.safeParse(res.json);
      if (parsed.success) return parsed.data;
      lastError = parsed.error.message.slice(0, 300);
      this.log.warn(`schema mismatch (attempt ${attempt}): ${lastError}`);
    }
    throw new Error(`model output did not match schema: ${lastError}`);
  }

  private async save(
    documentId: string,
    where: { pageFrom?: number; pageTo?: number; sheetName?: string | null },
    ex: Extraction,
    type: 'invoice' | 'receipt',
    flags: Flag[],
    lowOcr: boolean,
    sum: ExtractionSummary,
  ) {
    const review = reviewReasons(ex, flags, lowOcr);
    sum.types.add(type);
    const date = ex.invoice_date.value && /^\d{4}-\d{2}-\d{2}$/.test(ex.invoice_date.value) ? new Date(ex.invoice_date.value) : null;
    const dec = (v: string | null) => {
      const n = parseAmount(v);
      return n === null ? null : new Prisma.Decimal(n.toFixed(2));
    };
    await this.prisma.invoice.create({
      data: {
        documentId,
        pageFrom: where.pageFrom,
        pageTo: where.pageTo,
        sheetName: where.sheetName ?? null,
        documentType: type,
        invoiceNumber: ex.invoice_number.value,
        numberKey: numberKey(ex.invoice_number.value),
        invoiceDate: date,
        supplier: ex.supplier_name.value,
        customer: ex.customer_name.value,
        subtotal: dec(ex.subtotal.value),
        tax: dec(ex.tax.value),
        total: dec(ex.total.value),
        currency: ex.currency.value && /^[A-Z]{3}$/.test(ex.currency.value) ? ex.currency.value : null,
        fields: { ...ex, grounding_flags: flags } as unknown as Prisma.InputJsonValue,
        status: review.length ? 'needs_review' : 'completed',
        lineItems: {
          create: ex.line_items.map((l, i) => ({
            position: i + 1,
            description: l.description,
            quantity: parseAmount(l.quantity) === null ? null : new Prisma.Decimal(parseAmount(l.quantity)!),
            unitPrice: dec(l.unit_price),
            amount: dec(l.amount),
          })),
        },
        issues: { create: review.map((r) => ({ rule: r.rule, field: r.field, severity: 'review' as const, message: r.message })) },
      },
    });
    sum.invoices++;
    if (review.length) sum.needsReview++;
  }
}

/** Extraction-level reasons for manual review. Business rules (totals, duplicates) come in validation. */
export function reviewReasons(ex: Extraction, flags: Flag[], lowOcr: boolean) {
  const out: { rule: string; field: string | null; message: string }[] = [];
  for (const f of flags) {
    out.push({ rule: f.field === 'document_type' ? 'uncertain_document_type' : 'ungrounded_value', field: f.field, message: f.reason });
  }
  for (const f of KEY_FIELDS) {
    const v = ex[f];
    if (v.value !== null && v.confidence < MIN_FIELD_CONFIDENCE)
      out.push({ rule: 'low_confidence', field: f, message: `confidence ${v.confidence} below ${MIN_FIELD_CONFIDENCE}` });
  }
  if (lowOcr) out.push({ rule: 'low_ocr_confidence', field: null, message: 'source page OCR confidence is low' });
  return out;
}
