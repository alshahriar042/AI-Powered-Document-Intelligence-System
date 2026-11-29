import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { createHash } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import { DOCUMENT_QUEUE } from '../config';
import { PrismaService } from '../prisma.service';
import { ExtractorClient, FileError } from '../processing/extractor.client';
import { detectType } from './file-type';

export interface UploadResult {
  file: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  documentId?: string;
  reason?: string;
}

const JOB_OPTS = { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 1000 };

@Injectable()
export class DocumentsService {
  constructor(
    private prisma: PrismaService,
    @InjectQueue(DOCUMENT_QUEUE) private queue: Queue,
    private extractor: ExtractorClient,
  ) {}

  async intake(file: Express.Multer.File): Promise<UploadResult> {
    const head = await readHead(file.path);
    const type = detectType(head, file.originalname);
    if (!type) {
      await fs.unlink(file.path);
      return { file: file.originalname, status: 'rejected', reason: 'Unsupported or mismatched file type' };
    }
    if (file.size === 0) {
      await fs.unlink(file.path);
      return { file: file.originalname, status: 'rejected', reason: 'Empty file' };
    }

    const sha256 = await hashFile(file.path);
    const existing = await this.prisma.document.findUnique({ where: { sha256 } });
    if (existing) {
      await fs.unlink(file.path);
      return { file: file.originalname, status: 'duplicate', documentId: existing.id, reason: 'Same file already uploaded' };
    }

    const doc = await this.prisma.document.create({
      data: {
        originalName: file.originalname,
        kind: type.kind,
        mime: type.mime,
        size: file.size,
        sha256,
        storageName: file.filename,
        events: { create: { stage: 'upload', status: 'succeeded' } },
      },
    });
    await this.queue.add('process', { documentId: doc.id }, { ...JOB_OPTS, jobId: doc.id });
    return { file: file.originalname, status: 'accepted', documentId: doc.id };
  }

  list(status?: string, take = 50, skip = 0) {
    return this.prisma.document.findMany({
      where: status ? { status: status as never } : undefined,
      orderBy: { createdAt: 'desc' },
      take: Math.min(take, 200),
      skip,
      select: {
        id: true, originalName: true, kind: true, size: true, pageCount: true, status: true, detectedType: true,
        errorCode: true, errorMessage: true, createdAt: true,
      },
    });
  }

  async get(id: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: { events: { orderBy: { createdAt: 'asc' } }, _count: { select: { pages: true, invoices: true } } },
    });
    if (!doc) throw new NotFoundException();
    const { storageName, ...rest } = doc;
    return rest;
  }

  async pages(id: string) {
    await this.get(id);
    return this.prisma.documentPage.findMany({ where: { documentId: id }, orderBy: [{ sheetName: 'asc' }, { pageNo: 'asc' }] });
  }

  async pageImage(id: string, page: number): Promise<Buffer> {
    const doc = await this.prisma.document.findUnique({ where: { id }, select: { storageName: true, kind: true } });
    if (!doc) throw new NotFoundException();
    try {
      return await this.extractor.render(doc.storageName, doc.kind, page);
    } catch (e) {
      if (e instanceof FileError) throw new NotFoundException(e.message);
      throw e;
    }
  }

  retryFailed() {
    return retryFailedDocuments(this, this.prisma);
  }

  async invoices(id: string) {
    await this.get(id);
    return this.prisma.invoice.findMany({
      where: { documentId: id },
      orderBy: [{ pageFrom: 'asc' }, { sheetName: 'asc' }, { createdAt: 'asc' }],
      include: { lineItems: { orderBy: { position: 'asc' } }, issues: true },
    });
  }

  async reprocess(id: string) {
    await this.get(id);
    // reprocess = start clean (a worker retry, by contrast, resumes)
    await this.prisma.$transaction([
      this.prisma.invoice.deleteMany({ where: { documentId: id } }),
      this.prisma.document.update({ where: { id }, data: { status: 'queued', detectedType: null, skippedSegments: Prisma.DbNull, errorCode: null, errorMessage: null } }),
    ]);
    const job = await this.queue.getJob(id);
    if (job) await job.remove().catch(() => undefined); // a finished/failed job with the same id would block re-adding
    await this.queue.add('process', { documentId: id }, { ...JOB_OPTS, jobId: id });
    return { id, status: 'queued' };
  }
}

/** (method of DocumentsService, kept below for readability) */
export async function retryFailedDocuments(svc: DocumentsService, prisma: PrismaService) {
  // a corrupted/encrypted file fails the same way every time, so only processing errors are re-queued
  const failed = await prisma.document.findMany({ where: { status: 'failed' }, select: { id: true, errorCode: true } });
  const retry = failed.filter((d) => d.errorCode === 'processing_error');
  for (const d of retry) await svc.reprocess(d.id);
  return { requeued: retry.length, skippedFileErrors: failed.length - retry.length };
}

async function readHead(path: string): Promise<Buffer> {
  const fh = await fs.open(path, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
