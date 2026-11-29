import { NextResponse, type NextRequest } from 'next/server';

/** Pages need a session cookie; the API itself still verifies the token on every call. */
export function middleware(req: NextRequest) {
  if (!req.cookies.get('docintel_token')) {
    const url = new URL('/login', req.url);
    url.searchParams.set('next', req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!login|api|_next|favicon.ico).*)'] };
