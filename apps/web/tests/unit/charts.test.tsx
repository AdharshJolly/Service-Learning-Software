import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BarChart, LineChart, ProgressDonut } from '@/components/ui/charts';

describe('ProgressDonut', () => {
  it('rounds and exposes the value as an image label', () => {
    render(<ProgressDonut value={42.6} label="Weeks logged" />);
    expect(screen.getByRole('img', { name: 'Weeks logged: 43%' })).toBeInTheDocument();
    expect(screen.getByText('43%')).toBeInTheDocument();
  });

  it('clamps below 0 and above 100', () => {
    const { rerender } = render(<ProgressDonut value={-20} label="P" />);
    expect(screen.getByRole('img', { name: 'P: 0%' })).toBeInTheDocument();
    rerender(<ProgressDonut value={250} label="P" size={100} />);
    expect(screen.getByRole('img', { name: 'P: 100%' })).toHaveStyle({ width: '100px' });
  });
});

const data = [
  { label: 'Mon', value: 2 },
  { label: 'Tue', value: 8 },
  { label: 'Wed', value: 0 },
];

describe('BarChart', () => {
  it('draws one bar per datum and mirrors the data in a table', () => {
    const { container } = render(<BarChart data={data} label="Visits per day" />);
    expect(screen.getByRole('img', { name: 'Visits per day' })).toBeInTheDocument();
    expect(container.querySelectorAll('rect')).toHaveLength(3);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Visits per day')).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Tue\s*8/ })).toBeInTheDocument();
  });

  it('copes with empty data', () => {
    const { container } = render(<BarChart data={[]} label="Empty" height={80} />);
    expect(container.querySelectorAll('rect')).toHaveLength(0);
  });

  it('shows the empty text instead of a blank chart when every value is 0', () => {
    const { container } = render(
      <BarChart data={[{ label: 'A', value: 0 }, { label: 'B', value: 0 }]} label="Zeros" emptyText="Nothing yet" />,
    );
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('LineChart', () => {
  it('plots a polyline and a data table', () => {
    const { container } = render(<LineChart data={data} label="Trend" />);
    expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(3);
    expect(within(screen.getByRole('table')).getByRole('row', { name: /Mon\s*2/ })).toBeInTheDocument();
  });

  it('handles a single point without dividing by zero', () => {
    const { container } = render(<LineChart data={[{ label: 'Only', value: 5 }]} label="One" />);
    expect(container.querySelector('polyline')?.getAttribute('points')).not.toContain('NaN');
  });
});
