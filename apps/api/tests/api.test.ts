import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../src/index';

describe('Service Learning API Integration', () => {
  describe('Authentication & Authorization', () => {
    it('should reject requests without a token', async () => {
      const res = await app.request('/api/me');
      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data).toHaveProperty('error', 'Unauthorized');
    });

    it('should reject invalid token', async () => {
      const req = new Request('http://localhost/api/me', {
        headers: { Authorization: 'Bearer invalid_token' }
      });
      const res = await app.request(req);
      expect(res.status).toBe(401);
    });
  });

  describe('Weekly Progress Tracking Security', () => {
    it('should require authentication to get reporting periods', async () => {
      const res = await app.request('/api/reporting-periods');
      expect(res.status).toBe(401);
    });

    it('should require authorization to submit weekly updates', async () => {
      const req = new Request('http://localhost/api/weekly-updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teamId: '00000000-0000-0000-0000-000000000000',
          reportingPeriodId: '00000000-0000-0000-0000-000000000000',
          summary: 'Summary',
          workCompleted: 'Work',
          nextSteps: 'Next',
          action: 'DRAFT'
        })
      });
      const res = await app.request(req);
      expect(res.status).toBe(401);
    });
  });
});
