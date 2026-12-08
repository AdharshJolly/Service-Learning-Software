// Dev-tunnel mode only: set API_PROXY_TARGET (e.g. http://localhost:3001) to proxy /api/* through this
// server so the browser sees one origin. Leave it unset in production, where web and API are separate origins.
// Note: Next rewrites cannot proxy WebSockets, so the notification stream does not go live in this mode.
const apiProxyTarget = process.env.API_PROXY_TARGET?.replace(/\/$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The shared evidence contract ships as TypeScript source, so Next compiles it with the app.
  transpilePackages: ['@service-learning/validation'],
  async rewrites() {
    return apiProxyTarget ? [{ source: '/api/:path*', destination: `${apiProxyTarget}/api/:path*` }] : [];
  },
};

export default nextConfig;
