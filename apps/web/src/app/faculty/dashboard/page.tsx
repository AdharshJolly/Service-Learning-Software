"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Users, ChevronRight, Activity, CalendarDays, AlertCircle } from 'lucide-react';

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

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="animate-pulse flex flex-col items-center space-y-4">
          <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
          <p className="text-muted-foreground font-medium">Loading teams...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="max-w-2xl mx-auto mt-8 border-destructive/20 bg-destructive/5">
        <CardContent className="pt-6 text-center text-destructive">
          <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
          <p className="font-semibold text-lg">Error</p>
          <p className="mt-2">{error}</p>
          <Button variant="outline" className="mt-4" onClick={load}>Retry</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">Faculty Dashboard</h2>
        <p className="text-muted-foreground mt-2">Monitor and evaluate your assigned Service Learning teams.</p>
      </div>
      
      <div className="grid gap-6">
        <Card>
          <CardHeader className="bg-secondary/20 border-b border-border">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center space-x-2">
                  <Users className="w-5 h-5 text-primary" />
                  <span>Assigned Teams</span>
                </CardTitle>
                <CardDescription className="mt-1">
                  You are currently supervising {data?.teams.length} active {data?.teams.length === 1 ? 'team' : 'teams'}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {data?.teams.length === 0 ? (
              <div className="p-12 text-center text-muted-foreground">
                <Users className="w-12 h-12 mx-auto opacity-20 mb-3" />
                <p className="text-lg font-medium text-foreground">No teams assigned</p>
                <p>You have not been assigned any Service Learning teams for the current cycle.</p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {data?.teams.map(t => (
                  <li key={t.id} className="p-6 hover:bg-secondary/20 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center space-x-3">
                          <h3 className="text-lg font-semibold">{t.name}</h3>
                          <Badge variant="default" className="border-none">Active</Badge>
                        </div>
                        <div className="flex items-center text-sm text-muted-foreground space-x-4">
                          <span className="flex items-center"><Activity className="w-4 h-4 mr-1 opacity-60" /> Weekly Progress</span>
                          <span className="flex items-center"><CalendarDays className="w-4 h-4 mr-1 opacity-60" /> Current Cycle</span>
                        </div>
                      </div>
                      <div className="flex-shrink-0">
                        <Button 
                          onClick={() => router.push(`/faculty/teams/${t.id}`)}
                          className="w-full sm:w-auto"
                        >
                          Review Progress
                          <ChevronRight className="w-4 h-4 ml-1" />
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
