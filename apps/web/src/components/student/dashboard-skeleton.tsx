import { Card, CardContent } from '@/components/ui/card';
import { Skeleton, SkeletonGroup } from '@/components/ui/skeleton';

/** Four placeholder KPI cards, matching `StatGrid`. */
export function StatStripSkeleton() {
  return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i}>
            <CardContent className="flex items-start gap-4 p-4 sm:p-5">
              <Skeleton className="size-11 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-32" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
  );
}

/** Placeholder for a table-style panel: heading plus a few rows. */
export function PanelSkeleton({ rows = 4 }: Readonly<{ rows?: number }>) {
  return (
    <div className="space-y-3 rounded-xl border border-border p-4 sm:p-5">
      <Skeleton className="h-6 w-40" />
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  );
}

/** Placeholder for the dashboards that pair a stat strip with two panels (admin, faculty). */
export function OverviewSkeleton({ label }: Readonly<{ label: string }>) {
  return (
    <SkeletonGroup label={label} className="space-y-8">
      <StatStripSkeleton />
      <div className="grid gap-8 2xl:grid-cols-2">
        <PanelSkeleton />
        <PanelSkeleton />
      </div>
    </SkeletonGroup>
  );
}

/** Placeholder shaped like the student dashboard: stat strip, milestone panel, project and reports cards. */
export function DashboardSkeleton({ label = 'Loading your workspace...' }: Readonly<{ label?: string }>) {
  return (
    <SkeletonGroup label={label} className="space-y-8">
      <StatStripSkeleton />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:gap-8">
        <div className="space-y-4 rounded-xl border border-border p-4 sm:p-6">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-6 w-32" />
          <Card>
            <CardContent className="space-y-3 pt-5">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </CardContent>
          </Card>
        </div>
      </div>
    </SkeletonGroup>
  );
}
