import { describe, expect, it } from 'vitest';
import { visibleNav } from '@/lib/nav';

const labels = (status: string | null) => visibleNav('STUDENT', status).map((i) => i.label);

describe('visibleNav', () => {
  it('hides Progress and Field visits until the project is approved', () => {
    expect(labels(null)).toEqual(['Dashboard']);
    expect(labels('PROPOSED')).toEqual(['Dashboard']);
    expect(labels('REJECTED')).toEqual(['Dashboard']);
  });

  it('shows Progress and Field visits once approved', () => {
    for (const status of ['APPROVED', 'IN_PROGRESS', 'COMPLETED']) {
      expect(labels(status)).toEqual(['Dashboard', 'Progress', 'Field visits']);
    }
  });

  it('leaves other roles untouched', () => {
    expect(visibleNav('ADMIN', null).length).toBeGreaterThan(1);
    expect(visibleNav(undefined, null)).toEqual([]);
  });
});
