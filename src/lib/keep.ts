/**
 * Keeps the last answer of a costly read in memory. For `fresh` it is served as it is. After that,
 * until `stale`, it is still served at once while a new one is fetched behind it.
 */
interface Kept { at: number; value: Promise<unknown>; renewing: boolean }

// On globalThis because Next may bundle each route separately.
const g = globalThis as { __rivermouthKept?: Map<string, Kept> };
const kept = () => (g.__rivermouthKept ??= new Map());

export function keep<T>(key: string, run: () => Promise<T>, fresh = 60_000, stale = 15 * 60_000, now: () => number = Date.now): Promise<T> {
  const have = kept().get(key), age = have ? now() - have.at : Infinity;
  if (have && age < fresh) return have.value as Promise<T>;
  const store = (value: Promise<T>) => kept().set(key, { at: now(), value, renewing: false });
  if (have && age < stale) {
    if (!have.renewing) {
      have.renewing = true;
      // A failed renewal keeps the old answer, which the next caller tries to renew again.
      run().then((v) => store(Promise.resolve(v)), () => { have.renewing = false; });
    }
    return have.value as Promise<T>;
  }
  const value = run();
  store(value);
  value.catch(() => { if (kept().get(key)?.value === value) kept().delete(key); });
  return value;
}

/** Reads again now and keeps the answer, so that no visitor has to wait for it. A failure keeps the answer we have. */
export async function renew<T>(key: string, run: () => Promise<T>, now: () => number = Date.now): Promise<void> {
  const value = await run();
  kept().set(key, { at: now(), value: Promise.resolve(value), renewing: false });
}
