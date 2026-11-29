import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GeminiClient } from '../extraction/gemini.client';
import { PrismaService } from '../prisma.service';

export interface SearchFilters {
  supplier?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  minTotal?: number;
  maxTotal?: number;
}

const MAX_CHUNK_TEXT = 2000;
const vec = (v: number[]) => `[${v.join(',')}]`;

/** Owns the search index (chunks + embeddings) and both search modes. */
@Injectable()
export class SearchService {
  private log = new Logger(SearchService.name);

  constructor(private prisma: PrismaService, private llm: GeminiClient) {}

  /**
   * Two kinds of chunks: one per invoice/receipt (key facts + source text) for record search, and one per page or
   * sheet (invoice_id NULL) so every document is searchable by meaning, including ones with no invoice in them.
   */
  async indexDocument(documentId: string): Promise<string> {
    const invoices = await this.prisma.invoice.findMany({ where: { documentId }, select: { id: true } });
    await this.indexInvoices(invoices.map((i) => i.id), documentId);
    const pages = await this.indexPages(documentId);
    return `${invoices.length} record(s), ${pages} page(s) indexed`;
  }

  private async indexPages(documentId: string): Promise<number> {
    const pages = await this.prisma.documentPage.findMany({
      where: { documentId, text: { not: null } },
      orderBy: [{ sheetName: 'asc' }, { pageNo: 'asc' }],
      include: { document: { select: { originalName: true } } },
    });
    const usable = pages.filter((p) => (p.text ?? '').trim().length >= 20);
    if (!usable.length) return 0;
    const texts = usable.map((p) =>
      `${p.document.originalName}, ${p.sheetName ? `sheet ${p.sheetName}` : `page ${p.pageNo}`}:\n${p.text}`.slice(0, MAX_CHUNK_TEXT),
    );
    const vectors = await this.llm.embed(texts, 'RETRIEVAL_DOCUMENT');
    for (let i = 0; i < usable.length; i++) {
      await this.prisma.$executeRaw`
        INSERT INTO chunks (id, document_id, invoice_id, page_no, text, embedding)
        VALUES (gen_random_uuid(), ${documentId}, NULL, ${usable[i].pageNo}, ${texts[i]}, ${vec(vectors[i])}::vector)`;
    }
    return usable.length;
  }

  async indexInvoices(invoiceIds: string[], documentId?: string) {
    if (documentId) await this.prisma.chunk.deleteMany({ where: { documentId } });
    else await this.prisma.chunk.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
    if (!invoiceIds.length) return;

    const invoices = await this.prisma.invoice.findMany({ where: { id: { in: invoiceIds } }, include: { lineItems: true } });
    const texts: string[] = [];
    for (const inv of invoices) {
      const pages = inv.pageFrom
        ? await this.prisma.documentPage.findMany({
            where: { documentId: inv.documentId, pageNo: { gte: inv.pageFrom, lte: inv.pageTo ?? inv.pageFrom } },
            orderBy: { pageNo: 'asc' },
          })
        : [];
      const facts = [
        `Invoice ${inv.invoiceNumber ?? 'unknown'}`,
        inv.supplier && `from ${inv.supplier}`,
        inv.customer && `to ${inv.customer}`,
        inv.invoiceDate && `dated ${inv.invoiceDate.toISOString().slice(0, 10)}`,
        inv.total !== null && `total ${inv.total} ${inv.currency ?? ''}`,
      ].filter(Boolean).join(' ');
      const items = inv.lineItems.map((l) => l.description).filter(Boolean).join(', ');
      const source = pages.map((p) => p.text).join('\n');
      texts.push(`${facts}.${items ? ` Items: ${items}.` : ''}\n${source}`.slice(0, MAX_CHUNK_TEXT));
    }

    const vectors = await this.llm.embed(texts, 'RETRIEVAL_DOCUMENT');
    for (let i = 0; i < invoices.length; i++) {
      await this.prisma.$executeRaw`
        INSERT INTO chunks (id, document_id, invoice_id, page_no, text, embedding)
        VALUES (gen_random_uuid(), ${invoices[i].documentId}, ${invoices[i].id}, ${invoices[i].pageFrom}, ${texts[i]}, ${vec(vectors[i])}::vector)`;
    }
  }

  /** Keyword: invoice number / supplier / customer match, or full-text match in the invoice's source pages. */
  async keyword(q: string, f: SearchFilters, limit: number) {
    const text = q.trim();
    const match = text
      ? Prisma.sql`AND (
          i.invoice_number ILIKE ${'%' + text + '%'} OR i.supplier ILIKE ${'%' + text + '%'} OR i.customer ILIKE ${'%' + text + '%'}
          OR (i.sheet_name IS NULL AND EXISTS (SELECT 1 FROM document_pages p WHERE p.document_id = i.document_id
                     AND p.page_no BETWEEN i.page_from AND coalesce(i.page_to, i.page_from)
                     AND to_tsvector('simple', coalesce(p.text, '')) @@ websearch_to_tsquery('simple', ${text}))))`
      : Prisma.empty;
    return this.prisma.$queryRaw`
      SELECT ${SELECT} FROM invoices i JOIN documents d ON d.id = i.document_id
      WHERE true ${match} ${filters(f)}
      ORDER BY i.invoice_date DESC NULLS LAST, i.created_at DESC LIMIT ${limit}`;
  }

  /** Documents by keyword: full-text over every page / sheet, or the file name. One row per matching page. */
  async keywordDocuments(q: string, f: DocumentFilters, limit: number) {
    const text = q.trim();
    if (!text) {
      return this.prisma.$queryRaw`
        SELECT ${DOC_SELECT}, NULL::int AS "pageNo", NULL AS "sheetName", NULL AS snippet
        FROM documents d WHERE true ${docFilters(f)} ORDER BY d.created_at DESC LIMIT ${limit}`;
    }
    return this.prisma.$queryRaw`
      SELECT ${DOC_SELECT}, p.page_no AS "pageNo", p.sheet_name AS "sheetName",
        ts_headline('simple', coalesce(p.text, ''), websearch_to_tsquery('simple', ${text}),
                    'MaxWords=35, MinWords=12, MaxFragments=2, StartSel=[[, StopSel=]]') AS snippet
      FROM document_pages p JOIN documents d ON d.id = p.document_id
      WHERE (to_tsvector('simple', coalesce(p.text, '')) @@ websearch_to_tsquery('simple', ${text})
             OR d.original_name ILIKE ${'%' + text + '%'}) ${docFilters(f)}
      ORDER BY ts_rank(to_tsvector('simple', coalesce(p.text, '')), websearch_to_tsquery('simple', ${text})) DESC,
               d.created_at DESC
      LIMIT ${limit}`;
  }

  /** Documents by meaning: nearest pages / sheets, any document type. */
  async semanticDocuments(q: string, f: DocumentFilters, limit: number) {
    if (!q.trim()) return [];
    const [v] = await this.llm.embed([q], 'RETRIEVAL_QUERY');
    return this.prisma.$queryRaw`
      SELECT ${DOC_SELECT}, c.page_no AS "pageNo", NULL AS "sheetName", left(c.text, 300) AS snippet,
        round((1 - (c.embedding <=> ${vec(v)}::vector))::numeric, 4) AS score
      FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE c.invoice_id IS NULL AND c.embedding IS NOT NULL ${docFilters(f)}
      ORDER BY c.embedding <=> ${vec(v)}::vector LIMIT ${limit}`;
  }

  /** Semantic: nearest invoices by meaning (works across wording and languages). */
  async semantic(q: string, f: SearchFilters, limit: number) {
    if (!q.trim()) return [];
    const [v] = await this.llm.embed([q], 'RETRIEVAL_QUERY');
    return this.prisma.$queryRaw`
      SELECT ${SELECT}, round((1 - (c.embedding <=> ${vec(v)}::vector))::numeric, 4) AS score
      FROM chunks c JOIN invoices i ON i.id = c.invoice_id JOIN documents d ON d.id = i.document_id
      WHERE c.embedding IS NOT NULL ${filters(f)}
      ORDER BY c.embedding <=> ${vec(v)}::vector LIMIT ${limit}`;
  }
}

export interface DocumentFilters {
  status?: string;
  type?: string; // detected type: invoice | receipt | mixed | other
  kind?: string; // pdf | image | xlsx | xls | csv
}

function docFilters(f: DocumentFilters): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (f.status) parts.push(Prisma.sql`AND d.status::text = ${f.status}`);
  if (f.type) parts.push(Prisma.sql`AND d.detected_type = ${f.type}`);
  if (f.kind) parts.push(Prisma.sql`AND d.kind = ${f.kind}`);
  return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
}

const DOC_SELECT = Prisma.sql`d.id AS "documentId", d.original_name AS "documentName", d.kind, d.detected_type AS "detectedType",
  d.status, d.created_at AS "createdAt"`;

const SELECT = Prisma.sql`i.id, i.document_id AS "documentId", i.document_type AS "documentType", d.original_name AS "documentName", i.invoice_number AS "invoiceNumber",
  i.invoice_date AS "invoiceDate", i.supplier, i.customer, i.total, i.currency, i.status, i.page_from AS "pageFrom", i.sheet_name AS "sheetName"`;

function filters(f: SearchFilters): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (f.supplier) parts.push(Prisma.sql`AND i.supplier ILIKE ${'%' + f.supplier + '%'}`);
  if (f.status) parts.push(Prisma.sql`AND i.status::text = ${f.status}`);
  if (f.dateFrom) parts.push(Prisma.sql`AND i.invoice_date >= ${f.dateFrom}::date`);
  if (f.dateTo) parts.push(Prisma.sql`AND i.invoice_date <= ${f.dateTo}::date`);
  if (f.minTotal !== undefined) parts.push(Prisma.sql`AND i.total >= ${f.minTotal}`);
  if (f.maxTotal !== undefined) parts.push(Prisma.sql`AND i.total <= ${f.maxTotal}`);
  return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
}
