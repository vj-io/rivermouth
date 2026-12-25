/** Fixed-window limits for public endpoints, counted in the database. */
import { createHmac, randomBytes } from 'node:crypto';
import { db } from '../db/index.ts';

// On globalThis because Next may bundle each route separately.
const g = globalThis as { __rivermouthSalt?: string };
const salt = () => process.env.REPORTER_HASH_SALT || (g.__rivermouthSalt ??= randomBytes(32).toString('hex'));

/**
 * Behind one proxy, only the LAST entry of X-Forwarded-For can be believed: the proxy appends the
 * address it saw, and everything to the left arrived with the request. X-Real-IP is not used,
 * because a proxy that does not set it passes the client's own value through.
 *
 * With two proxies that last entry is the outer proxy, the same for many people. CLIENT_ADDRESS_HEADER
 * then names a header the outer one always overwrites, such as cf-connecting-ip behind Cloudflare.
 */
function client(request: Request): string {
  const named = process.env.CLIENT_ADDRESS_HEADER;
  const address = ((named && request.headers.get(named)) || request.headers.get('x-forwarded-for')?.split(',').at(-1))?.trim().toLowerCase() || 'unknown';
  // One IPv6 customer holds a whole /64, so the first four groups are the client.
  if (address.includes(':') && !address.includes('.')) return address.split('::')[0].split(':').slice(0, 4).join(':');
  return address;
}

async function hit(key: string, windowStart: Date): Promise<number> {
  const [r] = await db.query<{ hits: number }>(
    `insert into rate_limits (key, window_start, hits) values ($1, $2, 1)
     on conflict (key, window_start) do update set hits = rate_limits.hits + 1 returning hits`,
    [createHmac('sha256', salt()).update(key).digest('hex'), windowStart.toISOString()]);
  return r.hits;
}

/**
 * Counts this call. Returns a 429 to send back, or null to go ahead. `overall` caps everyone
 * together, so inventing addresses does not buy unlimited calls.
 */
export async function limit(request: Request, name: string, max: number, windowSeconds: number, overall = max * 20): Promise<Response | null> {
  const windowMs = windowSeconds * 1000;
  const start = Math.floor(Date.now() / windowMs) * windowMs;
  // The client's own count comes first: someone over their limit must not use up everybody else's.
  if ((await hit(`${name}|${client(request)}`, new Date(start))) <= max) {
    const total = await hit(name, new Date(start));
    if (total === 1) await db.query("delete from rate_limits where window_start < now() - interval '1 day'");
    if (total <= overall) return null;
  }
  const retry = Math.max(1, Math.ceil((start + windowMs - Date.now()) / 1000));
  return Response.json({ error: 'too_many_requests', message: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(retry) } });
}
