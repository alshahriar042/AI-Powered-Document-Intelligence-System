/**
 * Backfill for documents processed before document-level search existed:
 *   - spreadsheet pages get their searchable text (rows as "Column: value | ...")
 *   - documents without page-level chunks get them (semantic document search)
 * Idempotent: documents that already have page chunks are skipped. Calls the embedding API.
 *   node dist/reindex.js            (docker compose exec api node dist/reindex.js)
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app.module';
import { PrismaService } from './prisma.service';
import { sheetText } from './processing/document.processor';
import { SearchService } from './search/search.service';

async function main() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] });
  const prisma = app.get(PrismaService);
  const search = app.get(SearchService);

  const sheets = await prisma.documentPage.findMany({ where: { method: 'sheet', text: null }, select: { id: true, rows: true } });
  for (const p of sheets) {
    const rows = (p.rows ?? []) as Record<string, string>[];
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    await prisma.documentPage.update({ where: { id: p.id }, data: { text: sheetText({ columns, rows }) } });
  }

  const todo = await prisma.$queryRaw<{ id: string; original_name: string }[]>`
    SELECT d.id, d.original_name FROM documents d
    WHERE d.status IN ('completed', 'needs_review')
      AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.invoice_id IS NULL)
    ORDER BY d.created_at`;
  let failed = 0;
  for (const d of todo) {
    try {
      console.log(`${d.original_name}: ${await search.indexDocument(d.id)}`);
    } catch (e) {
      failed++;
      console.error(`${d.original_name}: ${(e as Error).message}`);
    }
  }
  console.log(`sheet pages filled: ${sheets.length}; documents reindexed: ${todo.length - failed}; failed: ${failed}`);
  await app.close();
  process.exit(failed ? 1 : 0);
}
main();
