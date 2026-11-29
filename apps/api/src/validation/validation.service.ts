import { Injectable } from '@nestjs/common';
import { Invoice, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { compareInvoices } from './compare';
import { supplierKey, toCents } from './keys';
import { checkInvoice, RuleIssue } from './rules';

/** Issues written by AI extraction; validation never deletes these (a reviewer resolves them). */
export const EXTRACTION_RULES = ['ungrounded_value', 'low_confidence', 'low_ocr_confidence', 'uncertain_document_type'];
const BLOCKING: string[] = ['error', 'review'];

const isSheet = (i: { sheetName: string | null }) => i.sheetName !== null;

/**
 * Single owner of validation issues and invoice/document review status.
 * Runs rules, duplicate detection and cross-verification (PDF<->PDF, PDF<->Excel).
 */
@Injectable()
export class ValidationService {
  constructor(private prisma: PrismaService) {}

  /** Validate a document's invoices and every invoice that shares a number with them (other side of a pair). */
  async validateDocument(documentId: string): Promise<string> {
    const own = await this.prisma.invoice.findMany({ where: { documentId } });
    const keys = own.map((i) => i.numberKey).filter((k): k is string => !!k);
    const related = keys.length
      ? await this.prisma.invoice.findMany({ where: { numberKey: { in: keys }, documentId: { not: documentId } } })
      : [];

    const cv = await this.crossVerify(own, related);
    const all = [...own, ...related];
    let errors = 0;
    let review = 0;
    for (const inv of all) {
      const issues = await this.validateInvoice(inv.id);
      if (inv.documentId === documentId) {
        errors += issues.filter((i) => i.severity === 'error').length;
        review += issues.some((i) => BLOCKING.includes(i.severity)) ? 1 : 0;
      }
    }
    for (const docId of new Set(related.map((r) => r.documentId))) await this.refreshDocumentStatus(docId);
    return `${own.length} invoice(s): ${errors} error(s), ${review} need review; cross-check ${cv}`;
  }

  /**
   * Re-runs all rules for one invoice. An issue that still applies keeps its row (stable id, and a reviewer's
   * resolution stays); issues that no longer apply are removed; new ones are added.
   */
  async validateInvoice(invoiceId: string): Promise<RuleIssue[]> {
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lineItems: true } });
    const issues = [...checkInvoice(inv), ...(await this.duplicates(inv)), ...(await this.crossIssues(inv))];

    await this.prisma.$transaction(async (tx) => {
      const old = await tx.validationIssue.findMany({ where: { invoiceId, rule: { notIn: EXTRACTION_RULES } } });
      const byKey = new Map(old.map((o) => [`${o.rule}|${o.field}`, o]));
      const keep = new Set<string>();
      for (const i of issues) {
        const existing = byKey.get(`${i.rule}|${i.field}`);
        if (existing && !keep.has(existing.id)) {
          keep.add(existing.id);
          if (existing.message !== i.message || existing.severity !== i.severity) {
            await tx.validationIssue.update({ where: { id: existing.id }, data: { message: i.message, severity: i.severity } });
          }
        } else {
          await tx.validationIssue.create({ data: { invoiceId, ...i } });
        }
      }
      await tx.validationIssue.deleteMany({ where: { id: { in: old.filter((o) => !keep.has(o.id)).map((o) => o.id) } } });
      const blocking = await tx.validationIssue.count({ where: { invoiceId, resolvedAt: null, severity: { in: ['error', 'review'] } } });
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: blocking ? 'needs_review' : 'completed' } });
    });
    return issues;
  }

  /**
   * Completed when no record needs review. A document classified as containing no invoice/receipt is completed too
   * (its text is stored and searchable); a document *expected* to hold records but yielding none goes to review.
   * Leaves queued/failed alone.
   */
  async refreshDocumentStatus(documentId: string) {
    const doc = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!doc || ['queued', 'failed'].includes(doc.status)) return doc?.status;
    const [count, needs] = await Promise.all([
      this.prisma.invoice.count({ where: { documentId } }),
      this.prisma.invoice.count({ where: { documentId, status: 'needs_review' } }),
    ]);
    const nothingExpected = count === 0 && doc.detectedType === 'other';
    const status = needs > 0 || (count === 0 && !nothingExpected) ? 'needs_review' : 'completed';
    await this.prisma.document.update({ where: { id: documentId }, data: { status } });
    return status;
  }

  /**
   * Duplicates within the same kind of source (documents vs spreadsheet rows; a ledger row matching a PDF is a
   * cross-check, not a duplicate). Only the newer invoice is flagged, so the original stays clean.
   */
  private async duplicates(inv: Invoice): Promise<RuleIssue[]> {
    const or: Prisma.InvoiceWhereInput[] = [];
    if (inv.numberKey) or.push({ numberKey: inv.numberKey });
    if (inv.invoiceDate && inv.total !== null) or.push({ invoiceDate: inv.invoiceDate, total: inv.total });
    if (!or.length) return [];
    const candidates = await this.prisma.invoice.findMany({
      where: { id: { not: inv.id }, sheetName: isSheet(inv) ? { not: null } : null, createdAt: { lte: inv.createdAt }, OR: or },
      include: { document: { select: { originalName: true } } },
    });
    const sup = supplierKey(inv.supplier);
    const dup = candidates.find((c) => {
      const sameSupplier = !sup || !c.supplier || supplierKey(c.supplier) === sup;
      const sameNumber = !!inv.numberKey && c.numberKey === inv.numberKey;
      // two different printed numbers are two invoices (e.g. monthly rent: same supplier, date pattern and amount),
      // so supplier + date + total only counts when one side has no number
      const sameDateTotal = !!inv.invoiceDate && c.invoiceDate?.getTime() === inv.invoiceDate.getTime() && toCents(c.total) === toCents(inv.total);
      const numberMissing = !inv.numberKey || !c.numberKey;
      return sameSupplier && (sameNumber || (sameDateTotal && numberMissing && !!sup && !!c.supplier));
    });
    if (!dup || (dup.createdAt.getTime() === inv.createdAt.getTime() && dup.id > inv.id)) return [];
    return [{
      rule: 'duplicate_invoice', field: 'invoice_number', severity: 'error',
      message: `possible duplicate of ${dup.invoiceNumber ?? 'invoice'} in "${dup.document.originalName}" (${dup.id})`,
    }];
  }

  private async crossIssues(inv: Invoice): Promise<RuleIssue[]> {
    const rows = await this.prisma.crossVerification.findMany({
      where: { OR: [{ invoiceAId: inv.id }, { invoiceBId: inv.id }], status: { not: 'matched' } },
    });
    return rows.map((r) => {
      if (r.status === 'missing_in_other_source') {
        return { rule: 'missing_in_other_source', field: null, severity: 'warning' as const,
          message: isSheet(inv) ? 'ledger row has no matching document' : 'no matching ledger row' };
      }
      const fields = ((r.mismatches ?? []) as { field: string; a: string | null; b: string | null }[]);
      return { rule: 'cross_verification_mismatch', field: fields.map((f) => f.field).join(','), severity: 'review' as const,
        message: fields.map((f) => `${f.field}: ${f.a} vs ${f.b}`).join('; ') };
    });
  }

  /**
   * Pairs each invoice with others carrying the same (folded) number in other documents and records the field
   * comparison. Pair direction: document invoice first, ledger row second; between two documents, older first.
   */
  private async crossVerify(own: Invoice[], related: Invoice[]): Promise<string> {
    const ids = [...own, ...related].map((i) => i.id);
    // `related` holds every invoice sharing these numbers, so the whole group is rebuilt from scratch
    await this.prisma.crossVerification.deleteMany({ where: { OR: [{ invoiceAId: { in: ids } }, { invoiceBId: { in: ids } }] } });
    const ledgerExists = (await this.prisma.invoice.count({ where: { sheetName: { not: null } } })) > 0;
    const documentsExist = (await this.prisma.invoice.count({ where: { sheetName: null } })) > 0;
    const counts = { matched: 0, mismatched: 0, missing: 0 };
    const seen = new Set<string>();

    for (const inv of [...own, ...related]) {
      const partners = [...own, ...related].filter(
        (o) => o.id !== inv.id && o.documentId !== inv.documentId && o.numberKey && o.numberKey === inv.numberKey && !(isSheet(o) && isSheet(inv)),
      );
      for (const p of partners) {
        const [a, b] = order(inv, p);
        const key = `${a.id}|${b.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const mismatches = compareInvoices(a, b);
        const status = mismatches.length ? 'mismatched' : 'matched';
        counts[status]++;
        await this.prisma.crossVerification.create({
          data: { invoiceAId: a.id, invoiceBId: b.id, status, mismatches: mismatches as unknown as Prisma.InputJsonValue },
        });
      }
      // missing: only meaningful once the other kind of source has been uploaded at all
      const hasLedgerPartner = partners.some((p) => isSheet(p) !== isSheet(inv));
      const otherKindExists = isSheet(inv) ? documentsExist : ledgerExists;
      if (!hasLedgerPartner && otherKindExists && !seen.has(`${inv.id}|missing`)) {
        seen.add(`${inv.id}|missing`);
        counts.missing++;
        await this.prisma.crossVerification.create({ data: { invoiceAId: inv.id, status: 'missing_in_other_source' } });
      }
    }
    return `${counts.matched} matched, ${counts.mismatched} mismatched, ${counts.missing} missing`;
  }
}

function order(x: Invoice, y: Invoice): [Invoice, Invoice] {
  if (isSheet(x) !== isSheet(y)) return isSheet(x) ? [y, x] : [x, y];
  return x.createdAt <= y.createdAt ? [x, y] : [y, x];
}
