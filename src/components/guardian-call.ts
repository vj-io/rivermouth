'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export interface Said { ok: boolean; text: string }
/** Calls one guardian route, shows the server's own words when it refuses, and redraws the desk. */
export function useGuardian() {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<Said | null>(null);
  async function call(method: 'POST' | 'PATCH', path: string, body: object, done: string): Promise<boolean> {
    setBusy(true); setSaid(null);
    try {
      const r = await fetch(`/api/guardian/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { message?: string };
      setSaid(r.ok ? { ok: true, text: done } : { ok: false, text: j.message ?? 'That did not work. Nothing was changed.' });
      // 409 means what is on screen is out of date; 401 brings the sign-in back.
      if (r.ok || r.status === 401 || r.status === 409) router.refresh();
      return r.ok;
    } catch {
      setSaid({ ok: false, text: 'There is no connection, so nothing was changed. Try again.' });
      return false;
    } finally { setBusy(false); }
  }
  return { busy, said, call };
}
