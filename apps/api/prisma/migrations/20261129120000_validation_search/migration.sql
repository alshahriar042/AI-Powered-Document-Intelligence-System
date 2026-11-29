-- Day 3: matching key, cross-verification lookups, keyword and semantic search indexes.
ALTER TABLE "invoices" ADD COLUMN "number_key" TEXT;
CREATE INDEX "invoices_number_key_idx" ON "invoices"("number_key");
CREATE INDEX "cross_verifications_invoice_a_id_idx" ON "cross_verifications"("invoice_a_id");
CREATE INDEX "cross_verifications_invoice_b_id_idx" ON "cross_verifications"("invoice_b_id");

-- Keyword search over extracted page text (expression index; not modelled by Prisma).
CREATE INDEX "document_pages_text_fts_idx" ON "document_pages"
  USING GIN (to_tsvector('simple', coalesce("text", '')));

-- Semantic search: cosine distance on 768-d embeddings.
CREATE INDEX "chunks_embedding_hnsw_idx" ON "chunks" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "chunks_invoice_id_idx" ON "chunks"("invoice_id");
