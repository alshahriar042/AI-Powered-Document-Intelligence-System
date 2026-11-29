import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../auth/auth';
import { DocumentsService } from '../documents/documents.service';
import { SearchService } from '../search/search.service';
import { CorrectionDto, SearchQueryDto } from './dto';
import { InvoicesService } from './invoices.service';

@ApiTags('invoices')
@ApiBearerAuth()
@Controller()
export class InvoicesController {
  constructor(private invoices: InvoicesService, private search: SearchService, private docs: DocumentsService) {}

  @Get('invoices/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(id);
  }

  @Patch('invoices/:id')
  correct(@Param('id', ParseUUIDPipe) id: string, @Body() body: CorrectionDto, @CurrentUser() user: AuthUser) {
    return this.invoices.correct(id, body, user.email);
  }

  @Get('review-queue')
  reviewQueue(@Query('take') take = '50', @Query('skip') skip = '0') {
    return this.invoices.reviewQueue(Number(take) || 50, Number(skip) || 0);
  }

  @Get('cross-verifications')
  crossVerifications(@Query('status') status?: string) {
    return this.invoices.crossVerifications(status);
  }

  @Get('search')
  async find(@Query() q: SearchQueryDto) {
    const limit = Math.min(q.limit ?? 20, 100);
    const mode = q.mode ?? 'keyword';
    const text = q.q ?? '';
    if (q.scope === 'documents') {
      const f = { status: q.status, type: q.type, kind: q.kind };
      const results = mode === 'semantic' ? await this.search.semanticDocuments(text, f, limit) : await this.search.keywordDocuments(text, f, limit);
      return { mode, scope: 'documents', results };
    }
    if (q.status && !['completed', 'needs_review'].includes(q.status)) {
      throw new BadRequestException('status for invoices/receipts must be completed or needs_review');
    }
    const filters = { supplier: q.supplier, status: q.status, dateFrom: q.dateFrom, dateTo: q.dateTo, minTotal: q.minTotal, maxTotal: q.maxTotal };
    const results = mode === 'semantic' ? await this.search.semantic(text, filters, limit) : await this.search.keyword(text, filters, limit);
    return { mode, scope: 'records', results };
  }

  @Get('stats')
  stats() {
    return this.invoices.stats();
  }

  @Post('jobs/retry-failed')
  retryFailed() {
    return this.docs.retryFailed();
  }
}
