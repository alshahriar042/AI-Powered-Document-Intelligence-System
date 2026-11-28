import { BullModule } from '@nestjs/bullmq';
import { Controller, Get, Module } from '@nestjs/common';
import { config, DOCUMENT_QUEUE } from './config';
import { DocumentsController } from './documents/documents.controller';
import { DocumentsService } from './documents/documents.service';
import { ExtractionService } from './extraction/extraction.service';
import { GeminiClient } from './extraction/gemini.client';
import { PrismaService } from './prisma.service';
import { DocumentProcessor } from './processing/document.processor';
import { ExtractorClient } from './processing/extractor.client';

const queues = [BullModule.forRoot({ connection: config.redis }), BullModule.registerQueue({ name: DOCUMENT_QUEUE })];

@Controller('health')
class HealthController {
  @Get()
  health() {
    return { ok: true };
  }
}

/** HTTP API process. */
@Module({
  imports: queues,
  controllers: [HealthController, DocumentsController],
  providers: [PrismaService, DocumentsService],
})
export class ApiModule {}

/** Background worker process: runs the pipeline, serves no HTTP. Scaled separately from the API. */
@Module({
  imports: queues,
  providers: [PrismaService, ExtractorClient, GeminiClient, ExtractionService, DocumentProcessor],
})
export class WorkerModule {}
