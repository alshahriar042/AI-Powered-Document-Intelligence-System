import {
  BadRequestException, Controller, Get, Header, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { config } from '../config';
import { DocumentsService } from './documents.service';

const MAX_FILES = 50;

@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private docs: DocumentsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES, {
      // random name with no extension: the original name never touches the filesystem
      storage: diskStorage({ destination: config.uploadDir, filename: (_req, _f, cb) => cb(null, randomUUID()) }),
      limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
    }),
  )
  async upload(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files?.length) throw new BadRequestException('No files uploaded (field name: files)');
    const results = [];
    for (const f of files) results.push(await this.docs.intake(f));
    return { results };
  }

  @Get()
  list(@Query('status') status?: string, @Query('take') take = '50', @Query('skip') skip = '0') {
    return this.docs.list(status, Number(take) || 50, Number(skip) || 0);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.docs.get(id);
  }

  @Get(':id/pages')
  pages(@Param('id', ParseUUIDPipe) id: string) {
    return this.docs.pages(id);
  }

  @Get(':id/pages/:page/image')
  @Header('Content-Type', 'image/png')
  @Header('Cache-Control', 'private, max-age=3600')
  async pageImage(@Param('id', ParseUUIDPipe) id: string, @Param('page', ParseIntPipe) page: number) {
    return new StreamableFile(await this.docs.pageImage(id, page));
  }

  @Get(':id/invoices')
  invoices(@Param('id', ParseUUIDPipe) id: string) {
    return this.docs.invoices(id);
  }

  @Post(':id/reprocess')
  reprocess(@Param('id', ParseUUIDPipe) id: string) {
    return this.docs.reprocess(id);
  }
}
