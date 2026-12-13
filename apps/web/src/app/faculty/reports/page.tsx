import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/layout/page-header';
import { ReportPanel } from '@/components/reports/report-panel';
import { buttonClasses } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Faculty reports' };

export default function FacultyReportsPage() {
  return (
    <>
      <PageHeader title="Reports" description="Generate a snapshot of your assigned teams, or open a team record for an individual report.">
        <Link href="/faculty/teams" className={buttonClasses('outline')}>Find a team</Link>
      </PageHeader>
      <ReportPanel testId="faculty-report-panel" title="Faculty report" description="Download a PDF and presentation covering your assigned teams." scope={{ reportType: 'FACULTY' }} />
    </>
  );
}
