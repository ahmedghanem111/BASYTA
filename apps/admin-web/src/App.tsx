import { translate } from '@basyta/localization';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AdminErrorBoundary } from './components/AdminErrorBoundary';
import { EmptyState, PageHeader } from './components/ui';
import { AdminLayout } from './layouts/AdminLayout';
import { restoreAdminSession } from './lib/apiClient';
import { AdminCaptainsPage } from './pages/captains/AdminCaptainsPage';
import { AdminCaptainApplicationsPage } from './pages/captain-applications/AdminCaptainApplicationsPage';
import { AdminCustomersPage } from './pages/customers/AdminCustomersPage';
import { AdminDashboardPage } from './pages/dashboard/AdminDashboardPage';
import { AdminFinanceWorkspace } from './pages/finance/AdminFinanceWorkspace';
import { AdminGeographyPage } from './pages/geography/AdminGeographyPage';
import { AdminReportsPage } from './pages/reports/AdminReportsPage';
import { AdminRoutesPage } from './pages/routes/AdminRoutesPage';
import { AdminSettingsPage } from './pages/settings/AdminSettingsPage';
import { AdminTripsPage } from './pages/trips/AdminTripsPage';
import { useAdminStore } from './store/useAdminStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PlaceholderSection: React.FC<{ titleKey: string }> = ({ titleKey }) => {
  const locale = useAdminStore((s) => s.locale);
  return (
    <div>
      <PageHeader
        title={translate(locale, titleKey)}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, titleKey) },
        ]}
      />
      <EmptyState
        title={translate(locale, titleKey)}
        description={translate(locale, 'common.comingSoon')}
      />
    </div>
  );
};

export const App: React.FC = () => {
  useEffect(() => {
    void restoreAdminSession();
  }, []);

  return (
    <AdminErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<AdminLayout />}>
              <Route path="/" element={<AdminDashboardPage />} />
              <Route path="/users" element={<AdminCustomersPage />} />
              <Route path="/captains" element={<AdminCaptainsPage />} />
              <Route path="/captain-applications" element={<AdminCaptainApplicationsPage />} />
              <Route path="/geography" element={<AdminGeographyPage />} />
              <Route path="/routes" element={<AdminRoutesPage />} />
              <Route path="/trips" element={<AdminTripsPage />} />
              <Route path="/finance" element={<AdminFinanceWorkspace />} />
              <Route path="/complaints" element={<PlaceholderSection titleKey="adminWeb.sidebar.complaints" />} />
              <Route path="/reports" element={<AdminReportsPage />} />
              <Route path="/settings" element={<AdminSettingsPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </AdminErrorBoundary>
  );
};

export default App;
