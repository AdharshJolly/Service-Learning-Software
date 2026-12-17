import { describe, expect, it } from 'vitest';
import { isActive, visibleNav } from '@/lib/nav';

const labels = (status: string | null) => visibleNav('STUDENT', status).map((i) => i.label);

describe('visibleNav', () => {
  it('hides Progress and Field visits until the project is approved', () => {
    expect(labels(null)).toEqual(['Dashboard', 'Reports']);
    expect(labels('PROPOSED')).toEqual(['Dashboard', 'Reports']);
    expect(labels('REJECTED')).toEqual(['Dashboard', 'Reports']);
  });

  it('shows Progress and Field visits once approved', () => {
    for (const status of ['APPROVED', 'IN_PROGRESS', 'COMPLETED']) {
      expect(labels(status)).toEqual(['Dashboard', 'Progress', 'Field visits', 'Reports']);
    }
  });

  it('links to faculty workspaces and marks only the matching section active', () => {
    const items = visibleNav('FACULTY', null);
    expect(items.map((item) => item.label)).toEqual(['Dashboard', 'Reviews', 'Teams', 'Reports']);
    expect(items.filter((item) => isActive(item, '/faculty/teams/team-30')).map((item) => item.label)).toEqual(['Teams']);
    expect(visibleNav('ADMIN', null).some((item) => item.label === 'Reports')).toBe(false);
    expect(visibleNav('ADMIN', null).some((item) => item.label === 'Cycles')).toBe(true);
    expect(visibleNav(undefined, null)).toEqual([]);
  });
});
