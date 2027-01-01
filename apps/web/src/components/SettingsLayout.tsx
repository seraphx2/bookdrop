import { useQuery } from '@tanstack/react-query';
import { Archive, FolderSync, HardDriveDownload, Settings } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { api } from '../api';

export function SettingsLayout() {
  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStats,
    refetchInterval: 15_000,
  });

  const tabs = [
    { to: '/settings', label: 'Settings', icon: Settings, end: true },
    {
      to: '/settings/import',
      label: 'Import & Review',
      icon: HardDriveDownload,
      badge: stats?.unmatchedPending || undefined,
    },
    { to: '/settings/organize', label: 'Organize & Rename', icon: FolderSync },
    { to: '/settings/calibre', label: 'Calibre Migration', icon: Archive },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-3 flex flex-wrap items-center gap-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors border ${
                  isActive
                    ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900 border-transparent'
                }`
              }
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold">
                  {tab.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </div>

      <Outlet />
    </div>
  );
}
