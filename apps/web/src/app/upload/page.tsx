'use client';
import { ArrowRight, CheckCircle2, CloudUpload, Copy, Loader2, Trash2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type DragEvent } from 'react';
import { btn, btnPrimary, Card, FileIcon, PageHeader } from '@/components/ui';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv';
const MAX_MB = 50;
const FORMATS = ['PDF', 'JPG', 'PNG', 'TIFF', 'XLSX', 'XLS', 'CSV'];

interface Item {
  file: File;
  progress: number;
  state: 'ready' | 'uploading' | 'accepted' | 'duplicate' | 'rejected' | 'error';
  message?: string;
  documentId?: string;
}

function kindOf(name: string) {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'pdf') return 'pdf';
  if (['xlsx', 'xls', 'csv'].includes(ext)) return ext;
  return 'image';
}

/** One request per file so each gets its own progress bar and result (XHR: fetch has no upload progress). */
function uploadOne(file: File, onProgress: (p: number) => void): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('files', file);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let body: any = {};
      try { body = JSON.parse(xhr.responseText || '{}'); } catch { /* non-JSON error page */ }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => resolve({ status: 0, body: { message: 'Network error' } });
    xhr.open('POST', '/api/backend/documents');
    xhr.send(form);
  });
}

function StateLabel({ it }: { it: Item }) {
  switch (it.state) {
    case 'uploading': return <span className="flex items-center gap-1 text-xs text-blue-600"><Loader2 className="h-3.5 w-3.5 animate-spin" />{it.progress}%</span>;
    case 'accepted': return <span className="flex items-center gap-1 text-xs font-medium text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" />Queued</span>;
    case 'duplicate': return <span className="flex items-center gap-1 text-xs font-medium text-amber-700"><Copy className="h-3.5 w-3.5" />Already uploaded</span>;
    case 'rejected':
    case 'error': return <span className="flex items-center gap-1 text-xs font-medium text-red-600"><XCircle className="h-3.5 w-3.5" />{it.state === 'error' ? 'Failed' : 'Rejected'}</span>;
    default: return <span className="text-xs text-slate-400">Ready</span>;
  }
}

export default function UploadPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const add = (files: FileList | null) => {
    if (!files) return;
    const next = Array.from(files).map<Item>((file) =>
      file.size > MAX_MB * 1024 * 1024
        ? { file, progress: 0, state: 'rejected', message: `Larger than ${MAX_MB} MB` }
        : { file, progress: 0, state: 'ready' },
    );
    setItems((cur) => [...cur, ...next]);
  };

  const update = (i: number, patch: Partial<Item>) => setItems((cur) => cur.map((it, j) => (j === i ? { ...it, ...patch } : it)));

  async function start() {
    setBusy(true);
    for (let i = 0; i < items.length; i++) {
      if (items[i].state !== 'ready') continue;
      update(i, { state: 'uploading' });
      const { status, body } = await uploadOne(items[i].file, (p) => update(i, { progress: p }));
      if (status === 401) location.href = '/login?next=/upload';
      const r = body.results?.[0];
      if (status >= 200 && status < 300 && r) update(i, { state: r.status, documentId: r.documentId, message: r.reason, progress: 100 });
      else update(i, { state: 'error', message: Array.isArray(body.message) ? body.message.join('; ') : body.message ?? `HTTP ${status}` });
    }
    setBusy(false);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    add(e.dataTransfer.files);
  };

  const ready = items.filter((i) => i.state === 'ready').length;
  const done = items.filter((i) => i.state === 'accepted').length;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Upload documents" description="Invoices, receipts, scans, photos and ledgers. Each file is processed in the background." />

      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => picker.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && picker.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="Choose files to upload"
        className={`group cursor-pointer rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${drag
          ? 'border-brand-500 bg-brand-50' : 'border-slate-300 bg-white hover:border-brand-400 hover:bg-brand-50/40'}`}
      >
        <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl transition ${drag ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-600 group-hover:scale-105'}`}>
          <CloudUpload className="h-7 w-7" aria-hidden />
        </div>
        <p className="mt-4 text-base font-medium text-slate-900">Drop files here, or <span className="text-brand-600">browse</span></p>
        <p className="mt-1 text-sm text-slate-500">Up to {MAX_MB} MB per file · many files at once</p>
        <div className="mt-4 flex flex-wrap justify-center gap-1.5">
          {FORMATS.map((f) => <span key={f} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{f}</span>)}
        </div>
        <input ref={picker} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>

      {items.length > 0 && (
        <Card className="mt-6" padded={false}
          title={`${items.length} file${items.length === 1 ? '' : 's'}${done ? ` · ${done} queued` : ''}`}
          actions={
            <div className="flex gap-2">
              <button className={btn} disabled={busy} onClick={() => setItems([])}><Trash2 className="h-4 w-4" aria-hidden />Clear</button>
              <button className={btnPrimary} disabled={busy || !ready} onClick={start}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <CloudUpload className="h-4 w-4" aria-hidden />}
                {busy ? 'Uploading…' : `Upload ${ready || ''}`}
              </button>
            </div>
          }
        >
          <ul className="divide-y divide-slate-100">
            {items.map((it, i) => (
              <li key={i} className="flex items-center gap-3 px-5 py-3">
                <FileIcon kind={kindOf(it.file.name)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate text-sm font-medium text-slate-900" title={it.file.name}>{it.file.name}</p>
                    <StateLabel it={it} />
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100" aria-label={`upload progress ${it.progress}%`}>
                      <div className={`h-full rounded-full transition-all ${it.state === 'error' || it.state === 'rejected' ? 'bg-red-400' : it.state === 'duplicate' ? 'bg-amber-400' : 'bg-brand-500'}`}
                        style={{ width: `${it.state === 'rejected' ? 100 : it.progress}%` }} />
                    </div>
                    <span className="w-16 text-right text-xs tabular-nums text-slate-500">{(it.file.size / 1024).toFixed(0)} KB</span>
                  </div>
                  {it.message && <p className="mt-1 text-xs text-slate-500">{it.message}</p>}
                </div>
                {it.documentId && (
                  <Link href={`/documents/${it.documentId}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600" aria-label={`Open ${it.file.name}`}>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
