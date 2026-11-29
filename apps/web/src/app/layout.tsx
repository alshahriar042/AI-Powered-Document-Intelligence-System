import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Nav } from '@/components/ui';
import './globals.css';

export const metadata: Metadata = { title: 'DocIntel — Document Intelligence', description: 'Invoice extraction, validation and search' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
