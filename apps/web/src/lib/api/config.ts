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

export const API_URL = requireUrl('NEXT_PUBLIC_API_URL', process.env.NEXT_PUBLIC_API_URL);
