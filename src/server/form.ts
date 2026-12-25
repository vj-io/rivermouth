import type { FormBody } from '../components/letter-form.tsx';
import type { PublicBody } from './read.ts';

/** What the letter form needs to know about each water body. The lake has no gauge, so its map opens on Toledo's shore. */
export const formBodies = (bodies: PublicBody[]): FormBody[] =>
  bodies.map((b) => ({ slug: b.slug, name: b.name, kind: b.kind, address: b.address, centre: b.site ? [b.site.lon, b.site.lat] : [-83.35, 41.7] }));
