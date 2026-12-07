'use client';

/** Last-resort boundary: replaces the root layout, so it carries its own html and body and plain styles. */
export default function GlobalError({ reset }: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, display: 'grid', placeItems: 'center', minHeight: '100vh', background: '#fff', color: '#0b1b3a' }}>
        <main style={{ maxWidth: 420, padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 24, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ margin: '0 0 16px' }}>The portal hit an unexpected error. Try again.</p>
          <button type="button" onClick={reset} style={{ padding: '10px 18px', borderRadius: 8, border: 0, background: '#1d4ed8', color: '#fff', fontSize: 16, cursor: 'pointer' }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
