import type { NextConfig } from 'next';

// MapLibre runs its worker from a blob: URL and fetches tiles, glyphs and sprites from OpenFreeMap.
const csp = [
  "default-src 'self'",
  // Next injects inline bootstrap scripts; 'unsafe-eval' is only needed by the dev server.
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org https://gibs.earthdata.nasa.gov",
  "font-src 'self' data:",
  `connect-src 'self' https://tiles.openfreemap.org${process.env.NODE_ENV === 'development' ? ' ws:' : ''}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  output: 'standalone',
  // Pinned so a checkout nested inside another one (a git worktree) builds itself.
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  poweredByHeader: false,
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  // Files read at runtime by path, which the tracer cannot see.
  outputFileTracingIncludes: { '/**': ['./config/**', './prompts/**', './db/**', './fixtures/replay/**', './fixtures/emails/**'] },
  outputFileTracingExcludes: { '/**': ['./.data/**', './.claude/**', './video/**', './docs/**'] },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
};
export default nextConfig;
