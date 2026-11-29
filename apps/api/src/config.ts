export const config = {
  uploadDir: process.env.UPLOAD_DIR ?? '/data/uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 50),
  pdfBatchPages: Number(process.env.PDF_BATCH_PAGES ?? 25),
  extractorUrl: process.env.EXTRACTOR_URL ?? 'http://localhost:8000',
  gemini: {
    key: process.env.GEMINI_API_KEY ?? '',
    // flash-lite: ~1s responses in testing; the larger flash models timed out under load on the same key
    model: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    fallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-3.8-flash',
    rpm: Number(process.env.GEMINI_RPM ?? 30), // raise on a paid tier
    embedModel: process.env.GEMINI_EMBED_MODEL ?? 'gemini-embedding-001',

  },
  redis: { host: process.env.REDIS_HOST ?? 'localhost', port: Number(process.env.REDIS_PORT ?? 6379) },
};

export const DOCUMENT_QUEUE = 'documents';

export const auth = {
  jwtSecret: process.env.JWT_SECRET ?? '',
  jwtTtlSeconds: 8 * 3600,
  adminEmail: process.env.ADMIN_EMAIL ?? '',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
};
