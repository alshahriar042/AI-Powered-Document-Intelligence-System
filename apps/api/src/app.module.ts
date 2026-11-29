import { BullModule } from '@nestjs/bullmq';
import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController, AuthService, JwtAuthGuard, Public } from './auth/auth';
import { auth, config, DOCUMENT_QUEUE } from './config';
import { DocumentsController } from './documents/documents.controller';
import { DocumentsService } from './documents/documents.service';
import { ExtractionService } from './extraction/extraction.service';
import { GeminiClient } from './extraction/gemini.client';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { PrismaService } from './prisma.service';
import { DocumentProcessor } from './processing/document.processor';
import { ExtractorClient } from './processing/extractor.client';
import { SearchService } from './search/search.service';
import { ValidationService } from './validation/validation.service';

const queues = [BullModule.forRoot({ connection: config.redis }), BullModule.registerQueue({ name: DOCUMENT_QUEUE })];
const shared = [PrismaService, GeminiClient, ValidationService, SearchService];

@Controller('health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { ok: true };
  }
}

/** HTTP API process. Every route requires a JWT except health and login; requests are rate limited. */
@Module({
  imports: [
    ...queues,
    JwtModule.register({ secret: auth.jwtSecret, signOptions: { expiresIn: auth.jwtTtlSeconds } }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
  ],
  controllers: [HealthController, AuthController, DocumentsController, InvoicesController],
  providers: [
    ...shared,
    AuthService,
    ExtractorClient,
    DocumentsService,
    InvoicesService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class ApiModule {}

/** Background worker process: runs the pipeline, serves no HTTP. Scaled separately from the API. */
@Module({
  imports: queues,
  providers: [...shared, ExtractorClient, ExtractionService, DocumentProcessor],
})
export class WorkerModule {}
