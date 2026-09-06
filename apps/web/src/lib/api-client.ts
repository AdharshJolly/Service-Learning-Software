import { hc } from 'hono/client';
import type { AppType } from '@service-learning/api';

export const apiClient = hc<AppType>(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001');
