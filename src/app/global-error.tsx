'use client';
/** Shown only when the page frame itself fails, so it brings its own styles and depends on nothing. */
export default function GlobalError() {
  return (
    <html lang="en">
      <head><title>Something went wrong | Rivermouth</title></head>
      <body style={{ margin: 0, padding: '4rem 1.25rem', font: '18px/1.55 system-ui, sans-serif', color: '#10262b', background: '#fff' }}>
        <main style={{ maxWidth: '40rem', margin: '0 auto' }}>
          <h1 style={{ fontSize: '2.5rem', lineHeight: 1.1 }}>This page did not load.</h1>
          <p>Something failed on our side. Letters already sent are kept. Load the page again in a minute.</p>
          <p>For an active spill or anything that threatens people, call 911, or the National Response Center at <a style={{ color: '#0b5563' }} href="tel:+18004248802">1-800-424-8802</a>.</p>
        </main>
      </body>
    </html>
  );
}
