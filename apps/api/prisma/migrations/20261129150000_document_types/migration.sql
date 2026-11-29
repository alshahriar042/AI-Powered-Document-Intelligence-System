-- Documents are classified (invoice / receipt / mixed / other); records remember whether they are an invoice or a receipt.
ALTER TABLE "documents" ADD COLUMN "detected_type" TEXT;
ALTER TABLE "invoices" ADD COLUMN "document_type" TEXT NOT NULL DEFAULT 'invoice';

-- Existing documents: anything that produced records was an invoice document.
UPDATE "documents" d SET "detected_type" = 'invoice'
WHERE EXISTS (SELECT 1 FROM "invoices" i WHERE i."document_id" = d."id");

-- Page-level chunks (invoice_id NULL) are searched per document.
CREATE INDEX "chunks_document_id_idx" ON "chunks"("document_id");
