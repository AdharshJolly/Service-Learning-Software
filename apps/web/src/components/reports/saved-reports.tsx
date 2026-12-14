'use client';

import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { api, type ReportMeta } from '@/lib/api';
import { Section } from '@/components/layout/section';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatReportDate, ReportDownloads } from './report-downloads';

export function SavedReports({ teamId, testId, title = 'Student-generated reports', hideReportId, empty }: Readonly<{
  teamId?: string;
  testId: string;
  title?: string;
  hideReportId?: string;
  empty: string;
}>) {
  const [reports, setReports] = useState<ReportMeta[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void api.listReports(teamId).then(({ reports }) => {
      if (current) {
        setReports(reports);
        setFailed(false);
      }
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [teamId, attempt, hideReportId]);

  const visible = reports?.filter(report => report.id !== hideReportId);
  return (
    <div data-testid={testId}>
      <Section title={title}>
        {failed ? (
          <ErrorState minHeight="min-h-32" message="We couldn't load the saved reports." onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />
        ) : visible === undefined ? (
          <LoadingState minHeight="min-h-24" message="Loading saved reports…" />
        ) : visible.length === 0 ? (
          <p className="text-sm text-foreground-muted">{empty}</p>
        ) : (
          <ul className="divide-y divide-border">
            {visible.map(report => (
              <li key={report.id} data-report-id={report.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <FileText className="mt-1 size-5 shrink-0 text-primary-text" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="break-words font-medium">{report.scope.kind === 'TEAM' ? report.scope.teamName : 'Project report'}</p>
                    <p className="break-words text-sm text-foreground-muted">
                      {report.generatedBy.name} · <time dateTime={report.generatedAt}>{formatReportDate(report.generatedAt)}</time>
                    </p>
                  </div>
                </div>
                <ReportDownloads report={report} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
