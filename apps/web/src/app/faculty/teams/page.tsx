import type { Metadata } from 'next';
import { FacultyWorkspace } from '@/components/faculty/faculty-workspace';

export const metadata: Metadata = { title: 'Assigned teams' };

export default function FacultyTeamsPage() {
  return <FacultyWorkspace view="teams" />;
}
