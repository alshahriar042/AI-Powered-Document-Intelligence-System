import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsNumberString, IsOptional, IsString, IsUUID, Matches, MaxLength, Min,
  ValidateNested,
} from 'class-validator';

const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;

export class LineItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumberString() quantity?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) unit_price?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) amount?: string | null;
}

/** Only the fields sent are changed; null clears a value. Every change is written to the corrections audit log. */
export class CorrectionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) invoice_number?: string | null;
  @ApiPropertyOptional({ example: '2026-10-14' }) @IsOptional() @IsISO8601({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) invoice_date?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) supplier_name?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) customer_name?: string | null;
  @ApiPropertyOptional({ example: '1250.00' }) @IsOptional() @Matches(AMOUNT) subtotal?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) tax?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) total?: string | null;
  @ApiPropertyOptional({ example: 'BDT' }) @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string | null;

  @ApiPropertyOptional({ enum: ['invoice', 'receipt'], description: 'Fix the record type (receipts do not need a number)' })
  @IsOptional() @IsIn(['invoice', 'receipt']) document_type?: 'invoice' | 'receipt';

  @ApiPropertyOptional({ type: [LineItemDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineItemDto)
  line_items?: LineItemDto[];

  @ApiPropertyOptional({ description: 'Issue ids the reviewer accepts as checked (e.g. a confirmed duplicate warning)' })
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) resolve_issue_ids?: string[];
}

export class SearchQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) q?: string;
  @ApiPropertyOptional({ enum: ['keyword', 'semantic'] }) @IsOptional() @IsIn(['keyword', 'semantic']) mode?: 'keyword' | 'semantic';
  @ApiPropertyOptional({ enum: ['records', 'documents'], description: 'records = invoices/receipts; documents = any processed document, per page' })
  @IsOptional() @IsIn(['records', 'documents']) scope?: 'records' | 'documents';
  @ApiPropertyOptional({ enum: ['invoice', 'receipt', 'mixed', 'other'] }) @IsOptional() @IsIn(['invoice', 'receipt', 'mixed', 'other']) type?: string;
  @ApiPropertyOptional({ enum: ['pdf', 'image', 'xlsx', 'xls', 'csv'] }) @IsOptional() @IsIn(['pdf', 'image', 'xlsx', 'xls', 'csv']) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) supplier?: string;
  @ApiPropertyOptional({ description: 'records: completed | needs_review; documents: also queued | processing | failed' })
  @IsOptional() @IsIn(['queued', 'processing', 'completed', 'needs_review', 'failed']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() dateTo?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @Min(0) minTotal?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @Min(0) maxTotal?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}
