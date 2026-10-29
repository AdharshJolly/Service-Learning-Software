'use client';
import { useRef, useState } from 'react';
import type { CreateReportInput } from '@service-learning/validation';
import { api, type ReportFormat, type ReportMeta } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FileText, Presentation, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';

/** Ready -> Generating -> Generated | Failed (docs/reporting.md). */
type Phase = 'ready' | 'generating' | 'generated' | 'failed';

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-key`);
const fmtUtc = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const fmtSize = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

type Scope = { reportType: 'TEAM'; teamId: string } | { reportType: 'FACULTY'; facultyId?: string };

/**
 * One generation control for a team or a faculty scope. The server decides what the caller may report on; this only
 * sends the scope the page is already showing. One idempotency key per click-intent: a retry after a failure or a
 * double click reuses it, so the server returns the same report instead of making another.
 */
export function ReportPanel({ title, description, scope, testId }: { title: string; description: string; scope: Scope; testId: string }) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [report, setReport] = useState<ReportMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<ReportFormat | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  async function generate() {
    if (phase === 'generating') return;
    key.current ??= newKey();
    setPhase('generating');
    setError(null);
    setDownloadError(null);
    try {
      const res = await api.createReport({ ...scope, idempotencyKey: key.current } as CreateReportInput);
      setReport(res.report);
      setPhase('generated');
      key.current = null; // the next click is a new request for a newer snapshot
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'The report could not be generated');
      setPhase('failed');
    }
  }

  async function download(format: ReportFormat) {
    if (!report) return;
    setDownloading(format);
    setDownloadError(null);
    try {
      const blob = await api.fetchReportFile(report.id, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${report.reportType === 'TEAM' ? 'team' : 'faculty'}-report-${report.generatedAt.slice(0, 10).replace(/-/g, '')}.${format.toLowerCase()}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      setDownloadError(err instanceof Error ? err.message : 'The download failed');
    } finally {
      setDownloading(null);
    }
  }

  return (
    <Card className="border-border" data-testid={testId} data-phase={phase}>
      <CardHeader className="pb-3">
        <CardTitle as="h2" className="flex items-center"><FileText className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Button onClick={generate} disabled={phase === 'generating'} data-testid="report-generate">
            {phase === 'generating' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {phase === 'generating' ? 'Generating...' : phase === 'failed' ? 'Try again' : phase === 'generated' ? 'Generate a new report' : 'Generate report'}
          </Button>
          <span className="text-sm text-foreground-muted" data-testid="report-status" role="status" aria-live="polite">
            {phase === 'ready' && 'Ready'}
            {phase === 'generating' && 'Generating...'}
          </span>
        </div>

        {phase === 'failed' && error && (
          <div className="flex items-start gap-2 text-sm text-danger-text" role="alert" data-testid="report-error">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{error}</span>
          </div>
        )}

        {phase === 'generated' && report && (
          <div className="rounded-md border border-border p-4 space-y-3" data-testid="report-result" data-report-id={report.id}>
            <div className="flex items-center gap-2 font-medium"><CheckCircle2 className="w-4 h-4 text-success" />Report generated</div>
            <p className="text-sm text-foreground-muted" data-testid="report-generated-at">
              Generated at {fmtUtc(report.generatedAt)} · data as of {fmtUtc(report.dataCutoff)} · a snapshot: it will not change if the data does.
            </p>
            <div className="flex flex-wrap gap-3">
              {report.artifacts.map((a) => (
                <Button key={a.format} variant="outline" size="sm" onClick={() => download(a.format)} disabled={downloading !== null} data-testid={`report-download-${a.format.toLowerCase()}`}>
                  {a.format === 'PDF' ? <FileText className="w-4 h-4 mr-2" /> : <Presentation className="w-4 h-4 mr-2" />}
                  {downloading === a.format ? 'Downloading...' : `Download ${a.format}`} <span className="ml-2 text-foreground-muted">{fmtSize(a.sizeBytes)}</span>
                </Button>
              ))}
            </div>
            {downloadError && <p className="text-sm text-danger-text" role="alert" data-testid="report-download-error">{downloadError}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
