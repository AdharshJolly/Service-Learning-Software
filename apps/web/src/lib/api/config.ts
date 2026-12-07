/**
 * Public (browser-visible) configuration. Nothing secret may ever be added here.
 * NEXT_PUBLIC_* values are inlined at build time, so they must be referenced statically.
 */
function requireUrl(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is not set. Define it in apps/web/.env.local (see apps/web/.env.example).`);
  }
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`${name} must be a valid absolute URL (got "${value}").`);
  }
}

const rawApiUrl = process.env.NEXT_PUBLIC_API_URL;

/**
 * `NEXT_PUBLIC_API_URL=same-origin` (dev tunnels, paired with API_PROXY_TARGET in next.config.mjs) makes the browser
 * call the page's own origin. Production keeps using an absolute API origin.
 */
const sameOriginUrl = typeof window === 'undefined' ? '' : window.location.origin;

export const API_URL = rawApiUrl === 'same-origin' ? sameOriginUrl : requireUrl('NEXT_PUBLIC_API_URL', rawApiUrl);
