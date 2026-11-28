export const config = {
  uploadDir: process.env.UPLOAD_DIR ?? '/data/uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 50),
  pdfBatchPages: Number(process.env.PDF_BATCH_PAGES ?? 25),
  extractorUrl: process.env.EXTRACTOR_URL ?? 'http://localhost:8000',
  redis: { host: process.env.REDIS_HOST ?? 'localhost', port: Number(process.env.REDIS_PORT ?? 6379) },
};

export const DOCUMENT_QUEUE = 'documents';
