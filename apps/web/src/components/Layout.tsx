import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BookOpen,
  Compass,
  Shield,
  Sparkles,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { api } from '../api';

export function Layout() {
  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStats,
    refetchInterval: 15_000,
  });
  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.getHealth,
    refetchInterval: 60_000,
  });

  const navItems = [
    { to: '/', label: 'Library', icon: BookOpen, badge: stats?.totalBooks, end: true },
    { to: '/discover', label: 'Discover & Add', icon: Compass },
    {
      to: '/activity',
      label: 'Activity & Queue',
      icon: Activity,
      badge: stats?.activeDownloads || undefined,
      badgeColor: 'bg-indigo-500/20 text-indigo-300',
    },
  ];

  return (
    <div className="h-screen overflow-hidden flex bg-slate-950 text-slate-100">
      <aside className="w-64 shrink-0 border-r border-slate-800/80 bg-slate-900/60 flex flex-col">
        <div className="px-5 py-5 border-b border-slate-800/80 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="font-bold tracking-tight text-lg leading-tight">Bookdrop</h1>
            <p className="text-xs text-slate-400">Ebooks & Audiobooks</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
                  }`
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                      item.badgeColor ?? 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="px-3 pb-3">
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
              }`
            }
          >
            <span className="flex items-center gap-3">
              <Shield className="w-4 h-4" />
              Admin
            </span>
            {stats?.unmatchedPending !== undefined && stats.unmatchedPending > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-amber-500/20 text-amber-300">
                {stats.unmatchedPending}
              </span>
            )}
          </NavLink>
        </div>

        <div className="px-4 py-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-500">
          <span>Version</span>
          <span>v{health?.version ?? '0.1.0'}</span>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="max-w-7xl mx-auto px-6 py-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
