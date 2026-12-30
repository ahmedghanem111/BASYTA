import { getDirection, translate } from '@basyta/localization';
import { useQueryClient } from '@tanstack/react-query';
import React from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AdminThemeToggle } from '../components/AdminThemeToggle';
import { Button, IconButton } from '../components/ui';
import { clearProactiveRefreshTimer, logoutAdminSession } from '../lib/apiClient';
import { useAdminStore } from '../store/useAdminStore';
import { adminColors as basytaColors } from '../theme/colors';

export interface NavItem {
  path: string;
  labelKey: string;
  group: 'operations' | 'setup' | 'monitoring';
  privileged?: boolean;
  requiredPermission?: string;
  requiredAnyPermissions?: string[];
  icon: React.ReactNode;
}

export function isNavItemLocked(
  item: Pick<NavItem, 'privileged' | 'requiredPermission' | 'requiredAnyPermissions'>,
  accessToken: string | null,
  tokenPermissions: string[] | null,
): boolean {
  if (!item.privileged) return false;
  if (!accessToken) return true;
  if (!tokenPermissions) return true;
  if (item.requiredAnyPermissions && item.requiredAnyPermissions.length > 0) {
    return !item.requiredAnyPermissions.some((perm) => tokenPermissions.includes(perm));
  }
  if (!item.requiredPermission) return true;
  return !tokenPermissions.includes(item.requiredPermission);
}

const iconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.75',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className: 'h-4 w-4 shrink-0',
  'aria-hidden': true,
};

const NAV_ITEMS: NavItem[] = [
  {
    path: '/',
    labelKey: 'adminWeb.sidebar.dashboard',
    group: 'operations',
    icon: (
      <svg {...iconProps}>
        <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
      </svg>
    ),
  },
  {
    path: '/trips',
    labelKey: 'adminWeb.sidebar.trips',
    group: 'operations',
    privileged: true,
    requiredPermission: 'orders:read',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="7" width="18" height="12" rx="2" />
        <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
      </svg>
    ),
  },
  {
    path: '/captains',
    labelKey: 'adminWeb.sidebar.captains',
    group: 'operations',
    privileged: true,
    requiredPermission: 'captains:read',
    icon: (
      <svg {...iconProps}>
        <circle cx="6.5" cy="17.5" r="2.5" />
        <circle cx="17.5" cy="17.5" r="2.5" />
        <path d="M9 17.5h6l-2-7h-4l-2 4" />
      </svg>
    ),
  },
  {
    path: '/captain-applications',
    labelKey: 'adminWeb.sidebar.captainApplications',
    group: 'operations',
    privileged: true,
    requiredPermission: 'captains:read',
    icon: (
      <svg {...iconProps}>
        <path d="M7 3h10l4 4v14H3V3z" />
        <path d="M7 12h10M7 16h7M15 3v5h5" />
      </svg>
    ),
  },
  {
    path: '/users',
    labelKey: 'adminWeb.sidebar.users',
    group: 'operations',
    privileged: true,
    requiredPermission: 'customers:read',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 20a7 7 0 0 1 14 0" />
      </svg>
    ),
  },
  {
    path: '/geography',
    labelKey: 'adminWeb.sidebar.geography',
    group: 'setup',
    privileged: true,
    requiredPermission: 'geography:read',
    icon: (
      <svg {...iconProps}>
        <path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z" />
        <circle cx="12" cy="11" r="2" />
      </svg>
    ),
  },
  {
    path: '/routes',
    labelKey: 'adminWeb.sidebar.routes',
    group: 'setup',
    privileged: true,
    requiredPermission: 'routes:read',
    icon: (
      <svg {...iconProps}>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </svg>
    ),
  },
  {
    path: '/finance',
    labelKey: 'adminWeb.sidebar.finance',
    group: 'setup',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <path d="M16 12h2" />
      </svg>
    ),
  },
  {
    path: '/complaints',
    labelKey: 'adminWeb.sidebar.complaints',
    group: 'monitoring',
    privileged: true,
    icon: (
      <svg {...iconProps}>
        <path d="M4 5h16v11H7l-3 3V5z" />
      </svg>
    ),
  },
  {
    path: '/reports',
    labelKey: 'adminWeb.sidebar.reports',
    group: 'monitoring',
    privileged: true,
    requiredAnyPermissions: ['financial:reports:read', 'audit:read'],
    icon: (
      <svg {...iconProps}>
        <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />
      </svg>
    ),
  },
  {
    path: '/settings',
    labelKey: 'adminWeb.sidebar.settings',
    group: 'monitoring',
    privileged: true,
    requiredPermission: 'settings:read',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" />
      </svg>
    ),
  },
];

const NAV_GROUPS: Array<{ id: NavItem['group']; labelKey: string }> = [
  { id: 'operations', labelKey: 'adminWeb.navGroups.operations' },
  { id: 'setup', labelKey: 'adminWeb.navGroups.setup' },
  { id: 'monitoring', labelKey: 'adminWeb.navGroups.monitoring' },
];

export const AdminLayout: React.FC = () => {
  const {
    locale,
    toggleLocale,
    sidebarOpen,
    toggleSidebar,
    accessToken,
    tokenPermissions,
    sessionStatus,
    sessionNotice,
    clearSession,
    setSessionNotice,
  } = useAdminStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const activeItem = NAV_ITEMS.find((item) => item.path === location.pathname) ?? NAV_ITEMS[0];

  const handleLogout = async () => {
    await logoutAdminSession();
    queryClient.clear();
  };

  const handleClearUnknownSession = () => {
    clearProactiveRefreshTimer();
    clearSession();
    queryClient.clear();
    navigate('/finance');
  };

  return (
    <div
      dir={getDirection(locale)}
      className="flex min-h-screen w-full overflow-x-hidden"
      style={{ backgroundColor: basytaColors.background }}
    >
      {/* Mobile/tablet backdrop when sidebar drawer is open */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={toggleSidebar}
          aria-hidden="true"
        />
      )}

      {sidebarOpen && (
        <aside
          aria-label={translate(locale, 'adminWeb.title')}
          className="fixed inset-y-0 start-0 z-40 flex w-64 shrink-0 flex-col justify-between overflow-y-auto p-4 lg:static"
          style={{ backgroundColor: basytaColors.sidebarBackground }}
        >
          <div>
            {/* Brand Card */}
            <div
              className="relative mb-5 flex items-center justify-center rounded-2xl border px-3 py-2.5 shadow-xs"
              style={{
                backgroundColor: basytaColors.brandSurface,
                borderColor: basytaColors.brandSurface,
              }}
            >
              <img
                src="/basyta-logo-light.png"
                alt={translate(locale, 'brand.name')}
                className="brand-logo--light h-20 w-auto object-contain"
              />
              <img
                src="/basyta-logo-dark.png"
                alt={translate(locale, 'brand.name')}
                className="brand-logo--dark h-20 w-auto object-contain"
              />
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={translate(locale, 'adminWeb.ui.closeMenu')}
                className="absolute end-2 top-2 rounded-lg p-1 text-sm lg:hidden"
                style={{ color: basytaColors.navy }}
              >
                ✕
              </button>
            </div>

            {/* Grouped Navigation */}
            <nav className="space-y-4">
              {NAV_GROUPS.map((group) => (
                <div key={group.id}>
                  <p
                    className="mb-1.5 px-3 text-[11px] font-bold tracking-wide"
                    style={{ color: basytaColors.onNavy, opacity: 0.7 }}
                  >
                    {translate(locale, group.labelKey)}
                  </p>
                  <div className="flex flex-col gap-1">
                    {NAV_ITEMS.filter((item) => item.group === group.id).map((item) => {
                      const isLocked = isNavItemLocked(item, accessToken, tokenPermissions);
                      if (isLocked) {
                        return (
                          <span
                            key={item.path}
                            aria-disabled="true"
                            title={translate(locale, 'adminWeb.auth.authRequiredHint')}
                            className="flex cursor-not-allowed items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-bold opacity-55"
                            style={{ color: basytaColors.onNavy }}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              {item.icon}
                              <span className="truncate">{translate(locale, item.labelKey)}</span>
                            </span>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.75"
                              className="h-3.5 w-3.5 shrink-0"
                            >
                              <rect x="5" y="11" width="14" height="10" rx="2" />
                              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                            </svg>
                          </span>
                        );
                      }

                      return (
                        <NavLink
                          key={item.path}
                          to={item.path}
                          end={item.path === '/'}
                          className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-bold transition"
                          style={({ isActive }) =>
                            isActive
                              ? {
                                  backgroundColor: basytaColors.turquoise,
                                color: basytaColors.buttonText,
                                }
                              : {
                                  color: basytaColors.onNavy,
                                }
                          }
                        >
                          <span className="flex min-w-0 items-center gap-3">
                            {item.icon}
                            <span className="truncate">{translate(locale, item.labelKey)}</span>
                          </span>
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>

          {/* Bottom Session Status Card (real state only, zero invented profile data) */}
          <div
            className="mt-6 space-y-2.5 rounded-2xl px-3.5 py-3"
            style={{ backgroundColor: basytaColors.navyLight }}
          >
            <div className="flex items-center gap-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: basytaColors.sidebarBackground,
                  color: basytaColors.onNavy,
                }}
              >
                <svg {...iconProps}>
                  <circle cx="12" cy="8" r="3.5" />
                  <path d="M5 20a7 7 0 0 1 14 0" />
                </svg>
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold" style={{ color: basytaColors.navy }}>
                  {sessionStatus === 'RESTORING'
                    ? translate(locale, 'adminWeb.auth.restoringSession')
                    : accessToken
                      ? translate(locale, 'adminWeb.auth.signedInSession')
                      : translate(locale, 'adminWeb.auth.notSignedIn')}
                </p>
                <p className="truncate text-[11px]" style={{ color: basytaColors.onNavy }}>
                  {translate(locale, 'adminWeb.auth.roleUnknown')}
                </p>
              </div>
            </div>
            {accessToken && (
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => void handleLogout()}
              >
                {translate(locale, 'adminWeb.auth.logout')}
              </Button>
            )}
          </div>
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b px-4 py-3 sm:px-6"
          style={{
            backgroundColor: basytaColors.surface,
            borderColor: basytaColors.border,
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <IconButton
              label={
                sidebarOpen
                  ? translate(locale, 'adminWeb.ui.closeMenu')
                  : translate(locale, 'adminWeb.ui.openMenu')
              }
              onClick={toggleSidebar}
            >
              <svg {...iconProps}>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </IconButton>
            <span
              className="truncate text-base font-extrabold sm:text-lg"
              style={{ color: basytaColors.navy }}
            >
              {translate(locale, activeItem.labelKey)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <AdminThemeToggle />
            <Button variant="primary" size="sm" onClick={toggleLocale}>
              {translate(locale, 'common.switchLanguage')}
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {sessionNotice === 'UNKNOWN_REFRESH_RESULT' && (
            <div
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-sm"
              style={{
                backgroundColor: 'var(--basyta-error-soft)',
                borderColor: basytaColors.coral,
              }}
              role="alert"
            >
              <div>
                <p className="font-bold" style={{ color: basytaColors.coralDark }}>
                  {translate(locale, 'adminWeb.auth.unknownRefreshTitle')}
                </p>
                <p className="mt-0.5 text-xs" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.auth.unknownRefreshBody')}
                </p>
              </div>
              <Button variant="danger" size="sm" onClick={handleClearUnknownSession}>
                {translate(locale, 'adminWeb.auth.clearAndSignIn')}
              </Button>
            </div>
          )}
          {sessionNotice === 'SERVER_LOGOUT_UNCONFIRMED' && (
            <div
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-xs font-semibold"
              style={{
                backgroundColor: basytaColors.surface,
                borderColor: basytaColors.golden,
                color: basytaColors.navy,
              }}
              role="status"
            >
              <span>{translate(locale, 'adminWeb.auth.logoutUnconfirmed')}</span>
              <Button variant="secondary" size="sm" onClick={() => setSessionNotice(null)}>
                {translate(locale, 'adminWeb.ui.close')}
              </Button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
};
