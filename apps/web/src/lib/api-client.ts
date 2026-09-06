import { hc } from 'hono/client';
import type { AppType } from '@service-learning/api';

const customFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  return fetch(input, {
    ...init,
    credentials: 'include',
  });
};

export const apiClient = hc<AppType>(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001', {
  fetch: customFetch
});
