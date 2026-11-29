'use client';
import {
  FileStack, GitCompareArrows, LayoutDashboard, LogOut, Menu, ScanSearch, Search, ShieldCheck, Upload, X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useApi } from '@/lib/api';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/upload', label: 'Upload', icon: Upload },
  { href: '/documents', label: 'Documents', icon: FileStack },
  { href: '/review', label: 'Review queue', icon: ShieldCheck, badge: 'review' as const },
  { href: '/cross-checks', label: 'Cross-checks', icon: GitCompareArrows },
  { href: '/search', label: 'Search', icon: Search },
];

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 shadow-sm">
        <ScanSearch className="h-[18px] w-[18px] text-white" aria-hidden />
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-slate-900">DocIntel</span>
    </Link>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const { data } = useApi<{ invoices: Record<string, number> }>('/stats', 15000);
  const toReview = data?.invoices?.needs_review ?? 0;
  return (
    <nav aria-label="Main" className="space-y-0.5">
      {NAV.map(({ href, label, icon: Icon, badge }) => {
        const active = href === '/' ? path === '/' : path.startsWith(href) || (href === '/documents' && path.startsWith('/invoices'));
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
            className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${active
              ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
            <Icon className={`h-4 w-4 ${active ? 'text-brand-600' : 'text-slate-400 group-hover:text-slate-600'}`} aria-hidden />
            <span className="flex-1">{label}</span>
            {badge && toReview > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{toReview}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

async function logout() {
  await fetch('/api/session', { method: 'DELETE' });
  location.href = '/login';
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  if (path.startsWith('/login')) return <>{children}</>;

  return (
    <div className="min-h-screen lg:pl-64">
      {/* desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-slate-200 bg-white px-4 py-5 lg:flex">
        <Brand />
        <div className="mt-8 flex-1"><NavLinks /></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
          Invoices, receipts, scans and ledgers — extracted, validated and searchable.
        </div>
        <button onClick={logout} className="mt-3 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
          <LogOut className="h-4 w-4 text-slate-400" aria-hidden /> Log out
        </button>
      </aside>

      {/* mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
        <Brand />
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-lg p-2 hover:bg-slate-100"><Menu className="h-5 w-5" /></button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-900/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 flex-col bg-white px-4 py-5 shadow-pop">
            <div className="flex items-center justify-between"><Brand />
              <button onClick={() => setOpen(false)} aria-label="Close menu" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-6 flex-1"><NavLinks onNavigate={() => setOpen(false)} /></div>
            <button onClick={logout} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
              <LogOut className="h-4 w-4" aria-hidden /> Log out
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
