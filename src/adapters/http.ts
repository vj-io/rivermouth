/** The one way the public data APIs are fetched: a 20 s limit and one retry on 429 or 5xx. */
export class SourceError extends Error {}

export const PAUSE = { retryMs: 2000 };

export async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        headers: { accept: 'application/json, application/geo+json', ...headers }, signal: AbortSignal.timeout(20_000),
        // fetch would carry a key header along to wherever a redirect points.
        redirect: 'X-Api-Key' in headers ? 'error' : 'follow',
      });
      text = await res.text();
    } catch (e) {
      throw new SourceError(`${host} did not answer (${e instanceof Error ? e.name : 'error'})`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      const after = Number(res.headers.get('retry-after'));
      await new Promise((r) => setTimeout(r, after > 0 && after <= 30 ? after * 1000 : PAUSE.retryMs));
      continue;
    }
    if (!res.ok) throw new SourceError(`${host} answered HTTP ${res.status}`);
    try { return JSON.parse(text); } catch { throw new SourceError(`${host} did not send JSON`); }
  }
}

/** Postgres text cannot hold NUL, so it is stripped from anything that came from outside. */
export const clean = (s: string): string => s.replaceAll('\u0000', '');
