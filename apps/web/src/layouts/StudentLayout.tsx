import { UserMenu } from '../components/layout/UserMenu';
import { STUDENT_NAV, visibleNav } from '../config/navigation';
import { RequireAuth } from '../features/auth/guards';
import { UnverifiedEmailBanner } from '../features/auth/UnverifiedEmailBanner';
import { useFeatures } from '../features/site/hooks';
import { DashboardLayout } from './DashboardLayout';

// The guard only decides what the UI shows; the API enforces the session on every request.
export function StudentLayout() {
  const features = useFeatures();
  return (
    <RequireAuth>
      <DashboardLayout
        areaLabel="My learning"
        navItems={visibleNav(STUDENT_NAV, features)}
        storageKey="lms.sidebar.student"
        headerActions={<UserMenu />}
        notice={<UnverifiedEmailBanner />}
      />
    </RequireAuth>
  );
}
