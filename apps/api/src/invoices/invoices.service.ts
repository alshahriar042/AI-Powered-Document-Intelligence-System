import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Invoice, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { SearchService } from '../search/search.service';
import { numberKey } from '../validation/keys';
import { EXTRACTION_RULES, ValidationService } from '../validation/validation.service';
import { CorrectionDto } from './dto';

type Scalar = 'invoice_number' | 'invoice_date' | 'supplier_name' | 'customer_name' | 'subtotal' | 'tax' | 'total' | 'currency';
const COLUMN: Record<Scalar, keyof Invoice> = {
  invoice_number: 'invoiceNumber', invoice_date: 'invoiceDate', supplier_name: 'supplier', customer_name: 'customer',
  subtotal: 'subtotal', tax: 'tax', total: 'total', currency: 'currency',
};
const MONEY = new Set(['subtotal', 'tax', 'total']);

const show = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);

@Injectable()
export class InvoicesService {
  private log = new Logger(InvoicesService.name);

  constructor(private prisma: PrismaService, private validation: ValidationService, private search: SearchService) {}

  async get(id: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        document: { select: { id: true, originalName: true, kind: true, status: true } },
        lineItems: { orderBy: { position: 'asc' } },
        issues: { orderBy: [{ resolvedAt: 'asc' }, { severity: 'asc' }] },
        corrections: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!inv) throw new NotFoundException();
    const cv = await this.prisma.crossVerification.findMany({ where: { OR: [{ invoiceAId: id }, { invoiceBId: id }] } });
    const partnerIds = cv.map((c) => (c.invoiceAId === id ? c.invoiceBId : c.invoiceAId)).filter((x): x is string => !!x);
    const partners = await this.prisma.invoice.findMany({
      where: { id: { in: partnerIds } },
      select: { id: true, invoiceNumber: true, sheetName: true, document: { select: { originalName: true } } },
    });
    const byId = new Map(partners.map((p) => [p.id, p]));
    const crossVerifications = cv.map((c) => ({
      ...c,
      partner: byId.get(c.invoiceAId === id ? c.invoiceBId ?? '' : c.invoiceAId) ?? null,
    }));
    return { ...inv, crossVerifications };
  }

  /**
   * Manual correction: audited per field, fixes the stored value, resolves the extraction flags on that field,
   * then re-validates (rules, duplicates, cross-checks) and re-indexes for search.
   */
  async correct(id: string, dto: CorrectionDto, by: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, include: { lineItems: { orderBy: { position: 'asc' } } } });
    if (!inv) throw new NotFoundException();
    const oldKey = inv.numberKey;
    const now = new Date();
    const fields = { ...(inv.fields as Record<string, unknown>) };

    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.InvoiceUpdateInput = {};
      for (const f of Object.keys(COLUMN) as Scalar[]) {
        const next = dto[f];
        if (next === undefined) continue;
        const before = show(inv[COLUMN[f]]);
        const after = next === null || next === '' ? null : MONEY.has(f) ? Number(next).toFixed(2) : next.trim();
        if (before === after) continue;
        await tx.correction.create({ data: { invoiceId: id, field: f, oldValue: before, newValue: after, correctedBy: by } });
        (data as Record<string, unknown>)[COLUMN[f]] =
          after === null ? null : f === 'invoice_date' ? new Date(after) : MONEY.has(f) ? new Prisma.Decimal(after) : after;
        if (f === 'invoice_number') data.numberKey = numberKey(after);
        fields[f] = { value: after, confidence: 1, source_page: null, evidence: `manual correction by ${by}` };
        await tx.validationIssue.updateMany({
          where: { invoiceId: id, field: f, rule: { in: EXTRACTION_RULES }, resolvedAt: null },
          data: { resolvedAt: now },
        });
      }

      if (dto.document_type !== undefined && dto.document_type !== inv.documentType) {
        await tx.correction.create({
          data: { invoiceId: id, field: 'document_type', oldValue: inv.documentType, newValue: dto.document_type, correctedBy: by },
        });
        data.documentType = dto.document_type;
        await tx.validationIssue.updateMany({
          where: { invoiceId: id, rule: 'uncertain_document_type', resolvedAt: null },
          data: { resolvedAt: now },
        });
      }

      if (dto.line_items !== undefined) {
        const before = inv.lineItems.map((l) => ({ description: l.description, quantity: show(l.quantity), unit_price: show(l.unitPrice), amount: show(l.amount) }));
        await tx.correction.create({
          data: { invoiceId: id, field: 'line_items', oldValue: JSON.stringify(before), newValue: JSON.stringify(dto.line_items), correctedBy: by },
        });
        await tx.invoiceLineItem.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceLineItem.createMany({
          data: dto.line_items.map((l, i) => ({
            invoiceId: id,
            position: i + 1,
            description: l.description ?? null,
            quantity: l.quantity == null ? null : new Prisma.Decimal(l.quantity),
            unitPrice: l.unit_price == null ? null : new Prisma.Decimal(l.unit_price),
            amount: l.amount == null ? null : new Prisma.Decimal(l.amount),
          })),
        });
        fields.line_items = dto.line_items.map((l) => ({ ...l, evidence: `manual correction by ${by}` }));
        await tx.validationIssue.updateMany({
          where: { invoiceId: id, field: { startsWith: 'line_items' }, rule: { in: EXTRACTION_RULES }, resolvedAt: null },
          data: { resolvedAt: now },
        });
      }

      if (dto.resolve_issue_ids?.length) {
        const issues = await tx.validationIssue.findMany({ where: { id: { in: dto.resolve_issue_ids }, invoiceId: id, resolvedAt: null } });
        if (issues.length !== dto.resolve_issue_ids.length) {
          throw new ConflictException('Some issues no longer exist or are already resolved; reload the invoice');
        }
        for (const issue of issues) {
          await tx.correction.create({
            data: { invoiceId: id, field: `issue:${issue.rule}`, oldValue: issue.message, newValue: 'resolved by reviewer', correctedBy: by },
          });
        }
        await tx.validationIssue.updateMany({ where: { id: { in: issues.map((i) => i.id) } }, data: { resolvedAt: now } });
      }

      data.fields = fields as Prisma.InputJsonValue;
      await tx.invoice.update({ where: { id }, data });
    });

    // re-check this invoice's document, and the group it belonged to before a number change
    await this.validation.validateDocument(inv.documentId);
    const updated = await this.prisma.invoice.findUniqueOrThrow({ where: { id } });
    if (oldKey && oldKey !== updated.numberKey) {
      const former = await this.prisma.invoice.findMany({ where: { numberKey: oldKey, documentId: { not: inv.documentId } } });
      for (const docId of new Set(former.map((f) => f.documentId))) await this.validation.validateDocument(docId);
    }
    if (dto.document_type !== undefined) {
      const types = await this.prisma.invoice.findMany({ where: { documentId: inv.documentId }, distinct: ['documentType'], select: { documentType: true } });
      await this.prisma.document.update({
        where: { id: inv.documentId },
        data: { detectedType: types.length === 1 ? types[0].documentType : 'mixed' },
      });
    }
    await this.validation.refreshDocumentStatus(inv.documentId);
    try {
      await this.search.indexInvoices([id]);
    } catch (e) {
      this.log.warn(`re-index after correction failed for ${id}: ${(e as Error).message}`); // keyword search still works
    }
    return this.get(id);
  }

  reviewQueue(take: number, skip: number) {
    return this.prisma.invoice.findMany({
      where: { status: 'needs_review' },
      orderBy: { createdAt: 'asc' },
      take: Math.min(take, 200),
      skip,
      select: {
        id: true, invoiceNumber: true, supplier: true, total: true, currency: true, pageFrom: true, sheetName: true, createdAt: true,
        document: { select: { id: true, originalName: true } },
        issues: { where: { resolvedAt: null }, select: { id: true, rule: true, field: true, severity: true, message: true } },
      },
    });
  }

  async crossVerifications(status?: string) {
    const rows = await this.prisma.crossVerification.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const ids = [...new Set(rows.flatMap((r) => [r.invoiceAId, r.invoiceBId]).filter((x): x is string => !!x))];
    const invoices = await this.prisma.invoice.findMany({
      where: { id: { in: ids } },
      select: { id: true, invoiceNumber: true, total: true, sheetName: true, document: { select: { originalName: true } } },
    });
    const byId = new Map(invoices.map((i) => [i.id, i]));
    return rows.map((r) => ({ ...r, invoiceA: byId.get(r.invoiceAId) ?? null, invoiceB: r.invoiceBId ? byId.get(r.invoiceBId) ?? null : null }));
  }

  async stats() {
    const docs = await this.prisma.document.groupBy({ by: ['status'], _count: true });
    const invoices = await this.prisma.invoice.groupBy({ by: ['status'], _count: true });
    const count = (rows: { status: string; _count: number }[], s: string) => rows.find((r) => r.status === s)?._count ?? 0;
    const ok = count(docs, 'completed') + count(docs, 'needs_review');
    const failed = count(docs, 'failed');
    const finished = ok + failed;
    // processing time of the latest run: last "extract started" -> last successful stage (excludes queue wait
    // and earlier runs of reprocessed documents)
    const [timing] = await this.prisma.$queryRaw<{ avg_ms: number | null; avg_ms_per_page: number | null }[]>`
      SELECT avg(t.ms)::float AS avg_ms, avg(t.ms / nullif(t.pages, 0))::float AS avg_ms_per_page FROM (
        SELECT d.id, d.page_count AS pages,
          extract(epoch FROM max(e.created_at) FILTER (WHERE e.status = 'succeeded')
                           - max(e.created_at) FILTER (WHERE e.stage = 'extract' AND e.status = 'started')) * 1000 AS ms
        FROM documents d JOIN processing_events e ON e.document_id = d.id
        WHERE d.status IN ('completed', 'needs_review') GROUP BY d.id) t
      WHERE t.ms >= 0`;
    return {
      documents: Object.fromEntries(docs.map((d) => [d.status, d._count])),
      invoices: Object.fromEntries(invoices.map((i) => [i.status, i._count])),
      successRate: finished ? ok / finished : null,
      failureRate: finished ? failed / finished : null,
      avgProcessingMs: timing?.avg_ms === null ? null : Math.round(timing.avg_ms),
      avgProcessingMsPerPage: timing?.avg_ms_per_page === null ? null : Math.round(timing.avg_ms_per_page),
    };
  }
}
