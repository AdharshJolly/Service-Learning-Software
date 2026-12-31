// Dev-tunnel mode only: set API_PROXY_TARGET (e.g. http://localhost:3001) to proxy /api/* through this
// server so the browser sees one origin. Leave it unset in production, where web and API are separate origins.
// Note: Next rewrites cannot proxy WebSockets, so the notification stream does not go live in this mode.
import { fileURLToPath } from 'node:url';

const apiProxyTarget = process.env.API_PROXY_TARGET?.replace(/\/$/, '');

// Evaluated at build time, like the inlined NEXT_PUBLIC_API_URL. 'same-origin' is already covered by 'self'.
const apiUrl = process.env.NEXT_PUBLIC_API_URL;
const apiOrigin = apiUrl && apiUrl !== 'same-origin' ? new URL(apiUrl).origin : '';
const isDev = process.env.NODE_ENV === 'development';

// 'unsafe-inline' is required by Next's inline bootstrap scripts; dropping it needs per-request nonces,
// which would make every page dynamic. 'unsafe-eval' is for the dev server's hot reload only.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  // The spreadsheet import unzips large sheets in a blob: Worker; without this it never finishes.
  "worker-src 'self' blob:",
  ["connect-src 'self'", apiOrigin, apiOrigin.replace(/^http/, 'ws')].filter(Boolean).join(' '),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// HSTS and nosniff are also set by the Caddy proxy in staging. No Permissions-Policy: field work uses
// the camera, microphone and location.
const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Dockerfile sets this so the image holds only the files the server needs. The tracing root is the monorepo root.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) }
    : {}),
  // The shared evidence contract ships as TypeScript source, so Next compiles it with the app.
  transpilePackages: ['@service-learning/validation'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    return apiProxyTarget ? [{ source: '/api/:path*', destination: `${apiProxyTarget}/api/:path*` }] : [];
  },
};

export default nextConfig;
