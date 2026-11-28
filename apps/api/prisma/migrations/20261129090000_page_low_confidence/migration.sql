-- OCR now runs inside extraction, so "needs OCR" is replaced by "OCR text is low confidence".
ALTER TABLE "document_pages" DROP COLUMN "needs_ocr",
ADD COLUMN "low_confidence" BOOLEAN NOT NULL DEFAULT false;
