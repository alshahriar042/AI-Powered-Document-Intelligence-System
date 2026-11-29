'use client';
import Link from 'next/link';
import { useRef, useState, type DragEvent } from 'react';
import { Badge, btnPrimary, Card } from '@/components/ui';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv';
const MAX_MB = 50;

interface Item {
  file: File;
  progress: number;
  state: 'ready' | 'uploading' | 'accepted' | 'duplicate' | 'rejected' | 'error';
  message?: string;
  documentId?: string;
}

/** One request per file so each gets its own progress bar and result (XHR: fetch has no upload progress). */
function uploadOne(file: File, onProgress: (p: number) => void): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('files', file);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => resolve({ status: xhr.status, body: JSON.parse(xhr.responseText || '{}') });
    xhr.onerror = () => resolve({ status: 0, body: { message: 'Network error' } });
    xhr.open('POST', '/api/backend/documents');
    xhr.send(form);
  });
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

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Upload documents</h1>
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => picker.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && picker.current?.click()}
        role="button"
        tabIndex={0}
        className={`cursor-pointer rounded-lg border-2 border-dashed p-10 text-center ${drag ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-white'}`}
      >
        <p className="font-medium">Drop files here or click to choose</p>
        <p className="mt-1 text-sm text-slate-500">PDF, JPG, PNG, TIFF, XLSX, XLS, CSV · up to {MAX_MB} MB each</p>
        <input ref={picker} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>

      {items.length > 0 && (
        <Card
          title={`${items.length} file(s)`}
          actions={
            <div className="flex gap-2">
              <button className="text-sm text-slate-500 hover:underline" disabled={busy} onClick={() => setItems([])}>Clear</button>
              <button className={btnPrimary} disabled={busy || !items.some((i) => i.state === 'ready')} onClick={start}>
                {busy ? 'Uploading…' : 'Upload'}
              </button>
            </div>
          }
        >
          <ul className="divide-y divide-slate-100">
            {items.map((it, i) => (
              <li key={i} className="flex items-center gap-3 py-2 text-sm">
                <span className="w-1/3 truncate" title={it.file.name}>{it.file.name}</span>
                <span className="w-20 text-right text-slate-500">{(it.file.size / 1024).toFixed(0)} KB</span>
                <div className="h-2 flex-1 rounded bg-slate-100" aria-label={`upload progress ${it.progress}%`}>
                  <div className="h-2 rounded bg-blue-500 transition-all" style={{ width: `${it.progress}%` }} />
                </div>
                <span className="w-56 text-right">
                  {it.documentId ? (
                    <Link className="text-blue-700 hover:underline" href={`/documents/${it.documentId}`}>{it.state} →</Link>
                  ) : (
                    <Badge value={it.state} />
                  )}
                  {it.message && <span className="ml-2 text-xs text-slate-500">{it.message}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
