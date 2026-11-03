import { Navigate, type RouteObject } from 'react-router';
import { pagePath } from '../config/navigation';
import { PageLoader } from '../components/ui/Spinner';
import { RedirectIfAuthenticated } from '../features/auth/guards';
import { PublicLayout } from '../layouts/PublicLayout';
import { DeviceResetPage } from '../pages/auth/DeviceResetPage';
import { ForgotPasswordPage } from '../pages/auth/ForgotPasswordPage';
import { LoginPage } from '../pages/auth/LoginPage';
import { RegisterPage } from '../pages/auth/RegisterPage';
import { ResetPasswordPage } from '../pages/auth/ResetPasswordPage';
import { VerifyEmailPage } from '../pages/auth/VerifyEmailPage';
import { ContactPage } from '../pages/ContactPage';
import { ContentPage } from '../pages/ContentPage';
import { CourseDetailPage } from '../pages/courses/CourseDetailPage';
import { CourseListPage } from '../pages/courses/CourseListPage';
import { HomePage } from '../pages/HomePage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import { SupportInfoPage } from '../pages/SupportInfoPage';

// The old short addresses of the standard pages now live at /p/:slug (ARCHITECTURE §10).
const pageRedirect = (slug: string): RouteObject => ({
  path: slug,
  element: <Navigate to={pagePath(slug)} replace />,
});

export const routes: RouteObject[] = [
  {
    element: <PublicLayout />,
    errorElement: <RouteErrorPage />,
    HydrateFallback: PageLoader,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'courses', element: <CourseListPage /> },
      { path: 'courses/:slug', element: <CourseDetailPage /> },
      { path: 'p/:slug', element: <ContentPage /> },
      pageRedirect('about'),
      pageRedirect('privacy'),
      pageRedirect('terms'),
      pageRedirect('refund-policy'),
      { path: 'contact', element: <ContactPage /> },
      { path: 'support', element: <SupportInfoPage /> },
      // Public certificate verification (works even while the feature is switched off).
      {
        path: 'verify',
        lazy: async () => ({
          Component: (await import('../pages/VerifyCertificatePage')).VerifyCertificatePage,
        }),
      },
      {
        path: 'verify/:number',
        lazy: async () => ({
          Component: (await import('../pages/VerifyCertificatePage')).VerifyCertificatePage,
        }),
      },
      {
        path: 'login',
        element: (
          <RedirectIfAuthenticated>
            <LoginPage />
          </RedirectIfAuthenticated>
        ),
      },
      {
        path: 'register',
        element: (
          <RedirectIfAuthenticated>
            <RegisterPage />
          </RedirectIfAuthenticated>
        ),
      },
      // Targets of emailed links (the API builds them from APP_URL).
      { path: 'verify-email', element: <VerifyEmailPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
      { path: 'device-reset', element: <DeviceResetPage /> },
      // Checkout and the payment status page (signed-in only; loaded on demand).
      {
        path: 'checkout/orders/:orderId',
        lazy: async () => ({
          Component: (await import('../pages/checkout/OrderStatusPage')).OrderStatusPage,
        }),
      },
      {
        path: 'checkout/:slug',
        lazy: async () => ({
          Component: (await import('../pages/checkout/CheckoutPage')).CheckoutPage,
        }),
      },
      // The lesson player: preview lessons are public, the rest need an enrollment (the API
      // decides). Loaded on demand so the catalogue doesn't download it.
      {
        path: 'learn/:courseId',
        lazy: async () => ({
          Component: (await import('../pages/learn/LearnCourseRedirect')).LearnCourseRedirect,
        }),
      },
      {
        path: 'learn/:courseId/lessons/:lessonId',
        lazy: async () => ({
          Component: (await import('../pages/learn/LessonPlayerPage')).LessonPlayerPage,
        }),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: 'dashboard',
    errorElement: <RouteErrorPage />,
    // Dashboards load as separate chunks so public visitors don't download them.
    lazy: async () => ({ Component: (await import('../layouts/StudentLayout')).StudentLayout }),
    children: [
      {
        index: true,
        lazy: async () => ({
          Component: (await import('../pages/dashboard/DashboardOverviewPage'))
            .DashboardOverviewPage,
        }),
      },
      {
        path: 'courses',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/MyCoursesPage')).MyCoursesPage,
        }),
      },
      {
        path: 'purchases',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/PurchasesPage')).PurchasesPage,
        }),
      },
      {
        path: 'certificates',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/CertificatesPage')).CertificatesPage,
        }),
      },
      {
        path: 'certificates/:certificateId',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/CertificatePage')).CertificatePage,
        }),
      },
      {
        path: 'profile',
        lazy: async () => ({
          Component: (await import('../pages/account/AccountSettingsPage')).AccountSettingsPage,
        }),
      },
      {
        path: 'sessions',
        lazy: async () => ({
          Component: (await import('../pages/account/SessionsPage')).SessionsPage,
        }),
      },
      {
        path: 'support',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/SupportPage')).SupportPage,
        }),
      },
      {
        path: 'support/:ticketId',
        lazy: async () => ({
          Component: (await import('../pages/dashboard/SupportTicketPage')).SupportTicketPage,
        }),
      },
    ],
  },
  {
    path: 'admin',
    errorElement: <RouteErrorPage />,
    lazy: async () => ({ Component: (await import('../layouts/AdminLayout')).AdminLayout }),
    children: [
      {
        index: true,
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminOverviewPage')).AdminOverviewPage,
        }),
      },
      {
        path: 'reports',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminReportsPage')).AdminReportsPage,
        }),
      },
      {
        path: 'announcements',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminAnnouncementsPage')).AdminAnnouncementsPage,
        }),
      },
      {
        path: 'certificates',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCertificatesPage')).AdminCertificatesPage,
        }),
      },
      {
        path: 'courses',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCoursesPage')).AdminCoursesPage,
        }),
      },
      {
        path: 'courses/:courseId',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCourseEditorPage')).AdminCourseDetailsPage,
        }),
      },
      {
        path: 'courses/:courseId/curriculum',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCourseEditorPage'))
            .AdminCourseCurriculumPage,
        }),
      },
      {
        path: 'categories',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCategoriesPage')).AdminCategoriesPage,
        }),
      },
      {
        path: 'videos',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminVideosPage')).AdminVideosPage,
        }),
      },
      {
        path: 'students',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminStudentsPage')).AdminStudentsPage,
        }),
      },
      {
        path: 'students/:userId',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminStudentDetailPage')).AdminStudentDetailPage,
        }),
      },
      {
        path: 'orders',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminOrdersPage')).AdminOrdersPage,
        }),
      },
      {
        path: 'orders/:orderId',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminOrderDetailPage')).AdminOrderDetailPage,
        }),
      },
      {
        path: 'payments',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminPaymentsPage')).AdminPaymentsPage,
        }),
      },
      {
        path: 'coupons',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminCouponsPage')).AdminCouponsPage,
        }),
      },
      {
        path: 'content',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminSiteContentPage')).AdminSiteContentPage,
        }),
      },
      {
        path: 'content/featured',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminFeaturedCoursesPage'))
            .AdminFeaturedCoursesPage,
        }),
      },
      {
        path: 'content/pages',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminPagesPage')).AdminPagesPage,
        }),
      },
      {
        path: 'content/pages/new',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminPageEditorPage')).AdminNewPagePage,
        }),
      },
      {
        path: 'content/pages/:slug',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminPageEditorPage')).AdminPageEditorPage,
        }),
      },
      {
        path: 'content/testimonials',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminTestimonialsPage')).AdminTestimonialsPage,
        }),
      },
      {
        path: 'content/leads',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminLeadsPage')).AdminLeadsPage,
        }),
      },
      {
        path: 'support',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminSupportPage')).AdminSupportPage,
        }),
      },
      {
        path: 'support/:ticketId',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminTicketPage')).AdminTicketPage,
        }),
      },
      {
        path: 'settings',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminSettingsPage')).AdminSettingsPage,
        }),
      },
      {
        path: 'audit-log',
        lazy: async () => ({
          Component: (await import('../pages/admin/AdminAuditLogPage')).AdminAuditLogPage,
        }),
      },
    ],
  },
];
