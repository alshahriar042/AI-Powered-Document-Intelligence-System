-- Sections classified "other" are remembered so a retry does not send them to the LLM again.
ALTER TABLE "documents" ADD COLUMN "skipped_segments" JSONB;
-- Page-level search chunks for spreadsheets record which sheet they came from.
ALTER TABLE "chunks" ADD COLUMN "sheet_name" TEXT;
