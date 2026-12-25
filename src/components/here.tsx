'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** A link in the site's own menu, underlined thickly when it is the page you are on. */
export function Here({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  const here = usePathname() === href;
  return <Link href={href} aria-current={here ? 'page' : undefined} className={`inline-block px-1 py-1.5 md:px-1.5 ${here ? 'decoration-3 underline-offset-4' : 'no-underline hover:underline'} ${className}`}>{children}</Link>;
}
