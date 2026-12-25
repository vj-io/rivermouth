import type { NextConfig } from 'next';

// The content security policy is made per response, in src/proxy.ts.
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
