'use client';
import { ChevronLeft, ChevronRight, Eye, ScanText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Card, Skeleton } from '@/components/ui';
import { useApi } from '@/lib/api';

interface Page {
  id: string;
  pageNo: number | null;
  sheetName: string | null;
  text: string | null;
  method: string;
  ocrConfidence: number | null;
}

const MAX_BUTTONS = 20;

/** Shows any processed document: page images for PDFs / images, extracted rows for spreadsheets. */
export function PageViewer({ documentId, kind, pageCount }: { documentId: string; kind: string; pageCount: number | null }) {
  const isSheet = ['xlsx', 'xls', 'csv'].includes(kind);
  const { data: pages } = useApi<Page[]>(`/documents/${documentId}/pages`);
  const [current, setCurrent] = useState(0);
  const [imageState, setImageState] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => setImageState('loading'), [current]);

  if (!pages) return <Card title="Preview" icon={Eye}><Skeleton className="h-96 w-full" /></Card>;
  if (!pages.length) return <Card title="Preview" icon={Eye}><p className="text-sm text-slate-500">No pages were extracted from this file.</p></Card>;

  const page = pages[Math.min(current, pages.length - 1)];
  const label = (p: Page) => (p.sheetName ? p.sheetName : String(p.pageNo));
  const nav = pages.length > 1 && (
    <div className="flex flex-wrap items-center gap-1">
      <button className="rounded-md p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30" disabled={current === 0}
        onClick={() => setCurrent(current - 1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
      {pages.length <= MAX_BUTTONS
        ? pages.map((p, i) => (
            <button key={p.id} onClick={() => setCurrent(i)} aria-label={`Show ${isSheet ? 'sheet' : 'page'} ${label(p)}`}
              className={`min-w-[1.75rem] rounded-md px-1.5 py-0.5 text-xs font-medium ${i === current ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              {label(p)}
            </button>
          ))
        : <span className="px-2 text-xs tabular-nums text-slate-500">{current + 1} / {pages.length}</span>}
      <button className="rounded-md p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30" disabled={current === pages.length - 1}
        onClick={() => setCurrent(current + 1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );

  return (
    <Card icon={Eye} title={isSheet ? `Sheet · ${page.sheetName}` : `Page ${page.pageNo} of ${pageCount ?? pages.length}`} actions={nav}>
      {!isSheet && imageState !== 'failed' && (
        <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
          {imageState === 'loading' && <Skeleton className="absolute inset-0 h-full w-full" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/backend/documents/${documentId}/pages/${page.pageNo}/image`} alt={`Page ${page.pageNo}`}
            onLoad={() => setImageState('ok')} onError={() => setImageState('failed')}
            className={`mx-auto w-full transition-opacity ${imageState === 'ok' ? 'opacity-100' : 'min-h-[24rem] opacity-0'}`} />
        </div>
      )}
      {!isSheet && imageState === 'failed' && <p className="text-sm text-slate-500">Preview unavailable for this page.</p>}
      {page.method === 'ocr' && page.ocrConfidence != null && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
          <ScanText className="h-3.5 w-3.5" aria-hidden />Read with OCR · confidence {page.ocrConfidence.toFixed(0)}%
        </p>
      )}
      <details className="group mt-3" open={isSheet}>
        <summary className="cursor-pointer select-none text-xs font-medium text-slate-600 hover:text-slate-900">Extracted text</summary>
        <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700">
          {page.text?.trim() || '(no text found on this page)'}
        </pre>
      </details>
    </Card>
  );
}
