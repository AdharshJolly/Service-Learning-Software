'use client';

import { useState } from 'react';
import { api, type ReportFormat, type ReportMeta } from '@/lib/api';
import { Button } from '@/components/ui/button';

const reportDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

// en-CA yields YYYY-MM-DD, so the file name uses the same Kolkata calendar day the page shows.
const reportFileDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

export function formatReportDate(iso: string) {
  return reportDate.format(new Date(iso));
}

const formatSize = (bytes: number) => bytes < 1024 * 1024
  ? `${(bytes / 1024).toFixed(1)} KB`
  : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function ReportDownloads({ report }: Readonly<{ report: ReportMeta }>) {
  const [downloading, setDownloading] = useState<ReportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(format: ReportFormat) {
    setDownloading(format);
    setError(null);
    try {
      const blob = await api.fetchReportFile(report.id, format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${report.reportType.toLowerCase()}-report-${reportFileDate.format(new Date(report.generatedAt)).replaceAll('-', '')}.${format.toLowerCase()}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The download failed');
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {report.artifacts.map(artifact => (
          <Button key={artifact.format} variant="outline" size="sm" className="min-h-11" disabled={downloading !== null}
            onClick={() => void download(artifact.format)} data-testid={`report-download-${artifact.format.toLowerCase()}`}>
            {downloading === artifact.format ? 'Downloading…' : `Download ${artifact.format}`}
            <span className="ml-2 text-foreground-muted">{formatSize(artifact.sizeBytes)}</span>
          </Button>
        ))}
      </div>
      {error && <p className="text-sm text-danger-text" role="alert" data-testid="report-download-error">{error}</p>}
    </div>
  );
}
