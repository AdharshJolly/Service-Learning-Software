'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { ReportPanel } from '@/components/reports/report-panel';
import { SavedReports } from '@/components/reports/saved-reports';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api';

export default function StudentReportsPage() {
  const [teamId, setTeamId] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [generatedId, setGeneratedId] = useState<string>();

  useEffect(() => {
    let current = true;
    void api.getMe().then(({ user }) => {
      if (current) setTeamId(user.teamId ?? null);
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [attempt]);

  let body: ReactNode;
  if (failed) {
    body = <ErrorState message="We couldn't load your team." onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />;
  } else if (teamId === undefined) {
    body = <LoadingState message="Loading your team…" />;
  } else if (teamId === null) {
    body = <Section title="Team reports" description="You can generate a project report once you join a team." />;
  } else {
    body = (
      <>
        <ReportPanel title="Generate a project report" description="Each report captures your team's progress at the time you generate it. Your assigned faculty can download it too."
          teamId={teamId} testId="team-report-panel" onGenerated={setGeneratedId} />
        <SavedReports teamId={teamId} testId="student-report-history" title="Saved reports" hideReportId={generatedId}
          empty={generatedId ? 'No earlier reports saved.' : 'Your team hasn’t generated a project report yet.'} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="Reports" description="Create a PDF and presentation of your team's project, weekly progress and fieldwork." />
      {body}
    </>
  );
}
