'use client';
import Link from 'next/link';
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="page pt-16">
      <h1 className="text-40 sm:text-64">This page did not load.</h1>
      <p className="mt-5 measure text-21 leading-normal">Something failed on our side, most likely the database. Letters and cases already sent are safe.</p>
      <p className="mt-6 flex flex-wrap items-center gap-6"><button type="button" onClick={reset} className="btn">Try again</button><Link href="/about">Read how Rivermouth works meanwhile</Link></p>
      <p className="mt-8 border-l-4 border-magenta pl-4">For an active spill, call 911 or the National Response Center on <a href="tel:18004248802">1-800-424-8802</a>.</p>
    </div>
  );
}
