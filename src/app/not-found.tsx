import type { Metadata } from 'next';
import Link from 'next/link';
export const metadata: Metadata = { title: 'No such page' };
export default function NotFound() {
  return (
    <div className="page pt-16">
      <h1 className="text-40 sm:text-64">Uncharted.</h1>
      <p className="mt-5 measure text-21 leading-normal">There is no page at this address. If you followed a link to a case, check its number: it looks like MAU-2026-0001.</p>
      <ul className="mt-6 space-y-2">
        <li><Link href="/">Write to a river</Link></li>
        <li><Link href="/network">See the waters Rivermouth looks after</Link></li>
        <li><Link href="/about">Read how it works</Link></li>
      </ul>
    </div>
  );
}
