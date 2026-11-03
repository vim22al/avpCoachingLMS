import { UserMenu } from '../components/layout/UserMenu';
import { ADMIN_NAV, visibleNav } from '../config/navigation';
import { RequireAdmin } from '../features/auth/guards';
import { useFeatures } from '../features/site/hooks';
import { DashboardLayout } from './DashboardLayout';

// The guard only decides what the UI shows; the API checks the ADMIN role on every request.
export function AdminLayout() {
  const features = useFeatures();
  return (
    <RequireAdmin>
      <DashboardLayout
        areaLabel="Admin"
        navItems={visibleNav(ADMIN_NAV, features)}
        storageKey="lms.sidebar.admin"
        headerActions={<UserMenu />}
      />
    </RequireAdmin>
  );
}
