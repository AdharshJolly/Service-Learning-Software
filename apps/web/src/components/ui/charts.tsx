import * as React from 'react';

/** Plain SVG charts. They read theme tokens through currentColor / CSS variables, so both themes work. */

export function ProgressDonut({ value, label, size = 148 }: Readonly<{ value: number; label: string; size?: number }>) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  const r = (size - 16) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${pct}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="12" className="stroke-border" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className="stroke-primary transition-[stroke-dashoffset] duration-slow"
        />
      </svg>
      <span className="absolute font-display text-3xl font-semibold tabular text-foreground">{pct}%</span>
    </div>
  );
}

export interface ChartDatum {
  label: string;
  value: number;
}

export function BarChart({
  data,
  label,
  height = 160,
  emptyText = 'No data yet',
}: Readonly<{ data: ChartDatum[]; label: string; height?: number; emptyText?: string }>) {
  if (data.every((d) => d.value === 0)) {
    return (
      <p className="flex items-center justify-center text-body text-foreground-muted" style={{ minHeight: height / 2 }}>
        {emptyText}
      </p>
    );
  }
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(6, data.length); // few bars stay slim instead of filling the card
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 100 ${height / 2}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label={label}>
        {data.map((d, i) => {
          const h = (d.value / max) * (height / 2 - 4);
          return <rect key={d.label} x={i * w + w * 0.2} y={height / 2 - h} width={w * 0.6} height={h} rx="1" className="fill-primary" />;
        })}
      </svg>
      <div className="mt-2 flex text-caption text-foreground-muted" aria-hidden="true">
        {data.map((d) => (
          <span key={d.label} className="break-words px-0.5 text-center leading-tight" style={{ width: `${w}%` }}>{d.label}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th scope="row">{d.label}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function LineChart({ data, label, height = 160 }: Readonly<{ data: ChartDatum[]; label: string; height?: number }>) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const step = data.length > 1 ? 100 / (data.length - 1) : 0;
  const pts = data.map((d, i) => `${i * step},${height / 2 - 4 - (d.value / max) * (height / 2 - 8)}`).join(' ');
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 100 ${height / 2}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label={label}>
        <polyline points={pts} fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke" className="stroke-primary" />
      </svg>
      <div className="mt-2 flex text-caption text-foreground-muted" aria-hidden="true">
        {data.map((d) => (
          <span key={d.label} className="flex-1 truncate text-center">{d.label}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th scope="row">{d.label}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
