import {
  ArrowLeftRight, Bell, BookOpen, CalendarDays, Camera, ClipboardCheck, FileText,
  Folder, LayoutDashboard, MapPin, Mic, Settings, TriangleAlert, UserCog, Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const icons = {
  dashboard: LayoutDashboard,
  progress: ClipboardCheck,
  visits: MapPin,
  reports: FileText,
  teams: Users,
  requests: ArrowLeftRight,
  classes: BookOpen,
  accounts: UserCog,
  settings: Settings,
  bell: Bell,
  project: Folder,
  calendar: CalendarDays,
  camera: Camera,
  audio: Mic,
  attention: TriangleAlert,
};

export type PortalIconName = keyof typeof icons;

const accents: Partial<Record<PortalIconName, string>> = {
  progress: 'text-teal-700 dark:text-teal-400',
  visits: 'text-teal-700 dark:text-teal-400',
  attention: 'text-warning-icon',
  reports: 'text-primary-text',
  calendar: 'text-primary-text',
};

export function PortalIcon({ name, className, inheritColor }: Readonly<{
  name: PortalIconName;
  className?: string;
  inheritColor?: boolean;
}>) {
  const Icon = icons[name];
  return (
    <Icon aria-hidden="true" strokeWidth={1.8}
      className={cn('size-[18px] shrink-0', !inheritColor && (accents[name] ?? 'text-foreground-muted'), className)} />
  );
}
