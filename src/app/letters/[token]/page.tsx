import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LetterThread } from '@/components/letter-thread';
import { readLetter } from '@/server/read';

// The address of this page is the writer's only key, so it is kept out of search engines and referrers.
export const metadata: Metadata = { title: 'Your letter', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function LetterPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const letter = await readLetter(token);
  if (!letter) notFound();
  return (
    <div className="page pt-10">
      <LetterThread token={token} first={letter} now={Date.now()} />
      <noscript><p className="mt-6 font-semibold">This page follows the agent by itself when JavaScript is on. Without it, reload the page to see what is new.</p></noscript>
      <p className="mt-14 max-w-2xl border-t border-shoal-2 pt-4 text-15">Only someone with this page&rsquo;s address can read it. Keep the address if you want to come back; there is no other way in. <Link href="/">Write another letter</Link></p>
    </div>
  );
}
