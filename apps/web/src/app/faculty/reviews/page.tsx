import type { Metadata } from 'next';
import { FacultyWorkspace } from '@/components/faculty/faculty-workspace';

export const metadata: Metadata = { title: 'Faculty review queue' };

export default async function FacultyReviewsPage({ searchParams }: Readonly<{ searchParams: Promise<{ queue?: string | string[] }> }>) {
  const { queue } = await searchParams;
  const initialQueue = queue === 'all' || queue === 'follow-up' ? queue : 'faculty';
  return <FacultyWorkspace key={initialQueue} view="reviews" initialQueue={initialQueue} />;
}
