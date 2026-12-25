/** The guardian's signed session cookie: `<expiry in ms>.<HMAC of it>`. Real time, never the demo clock. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const NAME = 'rivermouth_guardian';
export const SESSION_SECONDS = 8 * 3600;

// On globalThis because Next may bundle each route separately, and all of them must agree.
const g = globalThis as { __rivermouthSecret?: string };
const secret = () => process.env.SESSION_SECRET || (g.__rivermouthSecret ??= randomBytes(32).toString('hex'));
const mac = (text: string) => createHmac('sha256', secret()).update(`guardian-session:${text}`).digest('hex');

const cookie = (value: string, maxAge: number) =>
  `${NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${process.env.PUBLIC_BASE_URL?.startsWith('https:') ? '; Secure' : ''}`;

export function issueCookie(nowMs = Date.now()): string {
  const expires = String(nowMs + SESSION_SECONDS * 1000);
  return cookie(`${expires}.${mac(expires)}`, SESSION_SECONDS);
}
export const clearCookie = (): string => cookie('', 0);

function validValue(value: string, nowMs: number): boolean {
  const [expires, given, extra] = value.split('.');
  if (!expires || !given || extra !== undefined) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(expires))];
  return a.length === b.length && timingSafeEqual(a, b) && nowMs < Number(expires);
}

/** For route handlers: reads the Cookie header. */
export function validSession(cookieHeader: string | null, nowMs = Date.now()): boolean {
  const mine = cookieHeader?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${NAME}=`));
  return !!mine && validValue(mine.slice(NAME.length + 1), nowMs);
}

/** For server components. */
export async function isGuardian(): Promise<boolean> {
  const { cookies } = await import('next/headers.js');
  const value = (await cookies()).get(NAME)?.value;
  return !!value && validValue(value, Date.now());
}
