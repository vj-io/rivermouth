import { NextResponse, type NextRequest } from 'next/server';

const dev = process.env.NODE_ENV === 'development';

/** Only scripts that carry this response's own random mark may run, so a script that got into a page some other way does not. */
export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  // MapLibre runs its worker from a blob: URL and fetches tiles, glyphs and sprites from OpenFreeMap.
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://tiles.openfreemap.org",
    "font-src 'self' data:",
    `connect-src 'self' https://tiles.openfreemap.org${dev ? ' ws:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  // Next reads the mark from the request and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  // Next's own header for a page, plus no-transform: without it Cloudflare, in front of the live site, swaps every
  // email address in a page for a script's work, which this policy blocks and React then takes for a broken page.
  if (!/^\/api\/|\./.test(request.nextUrl.pathname)) response.headers.set('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate, no-transform');
  return response;
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
