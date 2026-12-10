import type { NextConfig } from 'next';
const config: NextConfig = {
  transpilePackages: ['@crewfloor/shared'],
  // The API's SSE stream must reach the browser unbuffered; Next's default
  // compression buffers the proxied rewrite response when the client sends
  // Accept-Encoding: gzip, so single events never flush.
  compress: false,
  // The browser tests' stack (scripts/e2e-stack.mjs) builds beside `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The dev badge defaults to bottom-left, over the rail's Expand button (#189).
  devIndicators: { position: 'bottom-right' },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_INTERNAL_URL || 'http://127.0.0.1:4310'}/api/:path*`,
      },
    ];
  },
};
export default config;
