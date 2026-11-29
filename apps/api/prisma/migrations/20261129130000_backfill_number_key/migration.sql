-- Fill number_key for invoices created before the column existed. Same folding as validation/keys.ts numberKey():
-- uppercase, keep A-Z0-9, O -> 0, I/L -> 1.
UPDATE "invoices"
SET "number_key" = nullif(translate(regexp_replace(upper("invoice_number"), '[^A-Z0-9]', '', 'g'), 'OIL', '011'), '')
WHERE "number_key" IS NULL AND "invoice_number" IS NOT NULL;
