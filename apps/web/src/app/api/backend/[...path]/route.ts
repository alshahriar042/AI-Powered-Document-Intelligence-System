import { cookies } from 'next/headers';
import { API_URL, TOKEN_COOKIE } from '@/lib/server';

/** Same-origin proxy to the NestJS API: turns the httpOnly cookie into a bearer token. Bodies are streamed (uploads). */
async function proxy(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (path.some((p) => p === '..' || p.includes('/'))) return new Response('Bad path', { status: 400 });
  const url = new URL(req.url);
  const target = `${API_URL}/api/${path.map(encodeURIComponent).join('/')}${url.search}`;

  const headers = new Headers();
  const type = req.headers.get('content-type');
  if (type) headers.set('content-type', type);
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (token) headers.set('authorization', `Bearer ${token}`);

  const init: RequestInit & { duplex?: 'half' } = { method: req.method, headers };
  if (!['GET', 'HEAD'].includes(req.method)) {
    init.body = req.body;
    init.duplex = 'half';
  }
  const res = await fetch(target, init);
  const out = new Headers();
  for (const h of ['content-type', 'cache-control']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
export const dynamic = 'force-dynamic';
