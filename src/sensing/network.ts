/** River lines and permitted dischargers, cached in the database. Owner: senses. */
import type { MapPayload } from '../lib/types.ts';
/** Refreshes the cache when it is older than a day. Safe to call every tick. */
export async function refreshNetwork(): Promise<void> { throw new Error('not built yet'); }
/** From the cache only. */
export async function getMap(slug: string): Promise<MapPayload | null> { throw new Error('not built yet'); }
