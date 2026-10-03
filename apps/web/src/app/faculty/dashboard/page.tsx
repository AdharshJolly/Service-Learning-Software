"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, ChevronRight, Activity, CalendarDays } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { StatCard } from '@/components/ui/stat-card';

export default function FacultyDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ teams: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const teamsRes = await apiClient.api.teams.$get();
      if (!teamsRes.ok) throw new Error('Unauthorized');
      
      setData({
        teams: (await teamsRes.json() as any).teams || [],
      });
    } catch (e: any) {
      if (e.message === 'Unauthorized') {
        router.push('/login');
      } else {
        setError('Failed to load dashboard data. Please try again later.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  if (loading) return <LoadingState message="Loading your assigned teams..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <PageHeader 
        title="Faculty Dashboard" 
        description="Monitor and evaluate your assigned Service Learning teams."
      />
      
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        <StatCard 
          title="Assigned Teams" 
          value={data?.teams.length.toString() || '0'} 
          icon={Users} 
          description="Active service learning groups"
        />
        <StatCard 
          title="Pending Reviews" 
          value="-" 
          icon={Activity} 
          description="Awaiting your feedback"
        />
      </div>

      <div className="space-y-6">
        <SectionHeader title="Your Teams" description="Select a team to review their project proposals and weekly progress." />
        
        <Card className="border-border shadow-sm">
          <CardContent className="p-0">
            {data?.teams.length === 0 ? (
              <EmptyState 
                icon={Users}
                title="No Teams Assigned"
                description="You have not been assigned any Service Learning teams for the current cycle. Check back later or contact the coordinator."
                className="border-none min-h-[300px]"
              />
            ) : (
              <div className="divide-y divide-border/60">
                {data?.teams.map(t => (
                  <div key={t.id} className="p-6 hover:bg-muted/30 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center space-x-3">
                        <h3 className="text-lg font-bold tracking-tight text-foreground">{t.name}</h3>
                        <StatusBadge status="ACTIVE" showIcon={false} className="h-6" />
                      </div>
                      <div className="flex flex-wrap items-center text-sm font-medium text-muted-foreground gap-4">
                        <span className="flex items-center"><Activity className="w-4 h-4 mr-1.5 opacity-70" /> Needs Review: -</span>
                        <span className="flex items-center"><CalendarDays className="w-4 h-4 mr-1.5 opacity-70" /> Current Cycle</span>
                      </div>
                    </div>
                    <div className="flex-shrink-0">
                      <Button 
                        onClick={() => router.push(`/faculty/teams/${t.id}`)}
                        className="w-full sm:w-auto shadow-sm"
                      >
                        Review Progress
                        <ChevronRight className="w-4 h-4 ml-1.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
