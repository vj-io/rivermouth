import type { Metadata } from 'next';
import { Archivo, Newsreader } from 'next/font/google';
import { Bands, Footer, Header } from '@/components/site';
import { siteStatus } from '@/server/status';
import './globals.css';

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' });
const newsreader = Newsreader({ subsets: ['latin'], style: 'italic', axes: ['opsz'], variable: '--font-newsreader', display: 'swap' });

// Every page shows this minute's readings and notices, so nothing is rendered at build time.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: process.env.PUBLIC_BASE_URL ? new URL(process.env.PUBLIC_BASE_URL) : undefined,
  title: { default: 'Rivermouth', template: '%s | Rivermouth' },
  // Phones make links of numbers and addresses they find in text. In a stranger's letter those must stay text.
  formatDetection: { telephone: false, email: false, address: false, date: false, url: false },
  description: 'Rivers with their own inbox. Write to one: it checks its sensors, writes back, and keeps asking until someone answers.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${newsreader.variable}`}>
      <body>
        <Header />
        <Bands s={await siteStatus()} />
        <main id="main" tabIndex={-1} className="outline-none">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
