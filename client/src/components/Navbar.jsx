import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { LayoutDashboard, BarChart3, LogOut, Flame } from 'lucide-react';

export function Navbar() {
  const { user, logout } = useAuth();
  const { isConnected } = useSocket();
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const navLinks = [
    { label: 'Jobs', path: '/jobs', icon: LayoutDashboard },
    { label: 'Stats', path: '/stats', icon: BarChart3 },
  ];

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Brand */}
          <div className="flex items-center gap-8">
            <Link to="/jobs" className="flex items-center gap-2 group rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
              <div className="w-9 h-9 rounded-lg bg-brand-700 flex items-center justify-center text-white shadow-sm group-hover:bg-brand-800 transition-colors">
                <Flame className="w-5 h-5 fill-current" aria-hidden="true" />
              </div>
              <span className="font-bold text-lg text-slate-900 tracking-tight">FireCrawl</span>
            </Link>

            {/* Navigation links */}
            <nav className="flex items-center gap-1" aria-label="Main">
              {navLinks.map(({ label, path, icon: Icon }) => {
                const isActive = location.pathname === path || (path === '/jobs' && location.pathname.startsWith('/jobs/'));
                return (
                  <Link
                    key={path}
                    to={path}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                      isActive
                        ? 'bg-slate-100 text-brand-700 font-semibold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    {label}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Connection status, User profile & actions */}
          <div className="flex items-center gap-4">
            {/* Realtime status indicator */}
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
              title={isConnected ? 'Connected to realtime Socket.io gateway' : 'Socket disconnected. Polling active.'}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span className="hidden sm:inline">
                {isConnected ? 'Live' : 'Reconnecting, using polling'}
              </span>
            </div>

            {user && (
              <Link
                to="/account"
                aria-label={`Account settings for ${user.name || user.email}`}
                aria-current={location.pathname === '/account' ? 'page' : undefined}
                className="flex items-center gap-3 rounded-lg px-1.5 py-1 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full border border-slate-200 object-cover"
                  />
                ) : (
                  <div aria-hidden="true" className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center">
                    {(user.name || user.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <span className="text-sm font-medium text-slate-700 hidden sm:inline">
                  {user.name || user.email}
                </span>
              </Link>
            )}

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              title="Log out"
              aria-label="Log out"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
