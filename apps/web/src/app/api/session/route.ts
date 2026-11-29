import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { API_URL, TOKEN_COOKIE } from '@/lib/server';

/** Login: the JWT goes into an httpOnly cookie, so page JavaScript never sees it. */
export async function POST(req: Request) {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return NextResponse.json({ message: data.message ?? 'Login failed' }, { status: res.status });
  (await cookies()).set(TOKEN_COOKIE, data.accessToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 8 * 3600,
  });
  return NextResponse.json({ user: data.user });
}

export async function DELETE() {
  (await cookies()).delete(TOKEN_COOKIE);
  return NextResponse.json({ ok: true });
}
