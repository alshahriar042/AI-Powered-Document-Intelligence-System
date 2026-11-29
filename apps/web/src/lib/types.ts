export type DocStatus = 'queued' | 'processing' | 'completed' | 'needs_review' | 'failed';

export interface DocumentRow {
  id: string;
  originalName: string;
  kind: string;
  size: number;
  pageCount: number | null;
  status: DocStatus;
  detectedType: 'invoice' | 'receipt' | 'mixed' | 'other' | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface DocumentHit {
  documentId: string;
  documentName: string;
  kind: string;
  detectedType: string | null;
  status: DocStatus;
  pageNo: number | null;
  sheetName: string | null;
  snippet: string | null;
  score?: string;
  match: DocMatch | null;
}

export interface Entities {
  emails: string[];
  phones: string[];
  amounts: string[];
  dates: string[];
}

export interface DocMatch {
  kind: 'rows' | 'text';
  header: string[] | null;
  rows: { cells: string[]; entities: Entities }[];
  context: string[];
  entities: Entities;
  more: number;
}

export interface ProcessingEvent {
  id: string;
  stage: string;
  status: string;
  message: string | null;
  durationMs: number | null;
  attempt: number;
  createdAt: string;
}

export interface DocumentDetail extends DocumentRow {
  events: ProcessingEvent[];
  _count: { pages: number; invoices: number };
}

export interface Issue {
  id: string;
  rule: string;
  field: string | null;
  severity: 'error' | 'warning' | 'review';
  message: string;
  resolvedAt?: string | null;
}

export interface LineItem {
  id?: string;
  description: string | null;
  quantity: string | null;
  unitPrice: string | null;
  amount: string | null;
}

export interface FieldMeta {
  value: string | null;
  confidence: number;
  source_page?: number | null;
  evidence: string | null;
}

export interface Invoice {
  id: string;
  documentId: string;
  pageFrom: number | null;
  pageTo: number | null;
  sheetName: string | null;
  documentType: 'invoice' | 'receipt';
  invoiceNumber: string | null;
  invoiceDate: string | null;
  supplier: string | null;
  customer: string | null;
  subtotal: string | null;
  tax: string | null;
  total: string | null;
  currency: string | null;
  status: DocStatus;
  fields: Record<string, FieldMeta | unknown>;
  lineItems: LineItem[];
  issues: Issue[];
}

export interface InvoiceDetail extends Invoice {
  document: { id: string; originalName: string; kind: string; status: DocStatus };
  corrections: { id: string; field: string; oldValue: string | null; newValue: string | null; correctedBy: string | null; createdAt: string }[];
  crossVerifications: {
    id: string;
    status: string;
    invoiceAId: string;
    invoiceBId: string | null;
    mismatches: { field: string; a: string | null; b: string | null }[] | null;
    partner: { id: string; invoiceNumber: string | null; sheetName: string | null; document: { originalName: string } } | null;
  }[];
}

export interface SearchHit {
  id: string;
  documentId: string;
  documentType: 'invoice' | 'receipt';
  documentName: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  supplier: string | null;
  customer: string | null;
  total: string | null;
  currency: string | null;
  status: DocStatus;
  pageFrom: number | null;
  sheetName: string | null;
  score?: string;
}
