import { z } from 'zod';

/** Every field carries its evidence so the grounding check can verify it against the source text. */
export const FIELD_NAMES = [
  'invoice_number', 'invoice_date', 'supplier_name', 'customer_name', 'subtotal', 'tax', 'total', 'currency',
] as const;
export type FieldName = (typeof FIELD_NAMES)[number];

const nullableString = z.string().nullable();

export const fieldSchema = z.object({
  value: nullableString,
  confidence: z.number().min(0).max(1),
  source_page: z.number().int().nullable().optional(),
  evidence: nullableString,
});
export type Field = z.infer<typeof fieldSchema>;

export const lineItemSchema = z.object({
  description: nullableString,
  quantity: nullableString,
  unit_price: nullableString,
  amount: nullableString,
  evidence: nullableString,
});
export type LineItem = z.infer<typeof lineItemSchema>;

export const DOCUMENT_TYPES = ['invoice', 'receipt', 'other'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const extractionSchema = z.object({
  document_type: z.enum(DOCUMENT_TYPES),
  ...Object.fromEntries(FIELD_NAMES.map((f) => [f, fieldSchema])),
  line_items: z.array(lineItemSchema),
}) as unknown as z.ZodType<Extraction>;

export type Extraction = Record<FieldName, Field> & { document_type: DocumentType; line_items: LineItem[] };

/** JSON Schema sent to the model (structured output). */
const jsonField = {
  type: 'object',
  properties: {
    value: { type: ['string', 'null'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    source_page: { type: ['integer', 'null'] },
    evidence: { type: ['string', 'null'] },
  },
  required: ['value', 'confidence', 'source_page', 'evidence'],
};

export const extractionJsonSchema = {
  type: 'object',
  properties: {
    document_type: { type: 'string', enum: [...DOCUMENT_TYPES] },
    ...Object.fromEntries(FIELD_NAMES.map((f) => [f, jsonField])),
    line_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: ['string', 'null'] },
          quantity: { type: ['string', 'null'] },
          unit_price: { type: ['string', 'null'] },
          amount: { type: ['string', 'null'] },
          evidence: { type: ['string', 'null'] },
        },
        required: ['description', 'quantity', 'unit_price', 'amount', 'evidence'],
      },
    },
  },
  required: ['document_type', ...FIELD_NAMES, 'line_items'],
};
