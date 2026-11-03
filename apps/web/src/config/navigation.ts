import type { LucideIcon } from 'lucide-react';
import {
  Award,
  BarChart3,
  BookOpen,
  CreditCard,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MonitorSmartphone,
  Receipt,
  ScrollText,
  Settings,
  Shield,
  Tag,
  Tags,
  User,
  Users,
  Video,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon?: LucideIcon;
  /** Match the path exactly (for index routes). */
  end?: boolean;
  /** Sidebar heading the item sits under; consecutive items with the same group share it. */
  group?: string;
  /** Only shown while this optional feature is switched on (GET /site `features`). */
  feature?: 'quizzes' | 'certificates';
}

/** Leaves out the items of optional features that are switched off. */
export function visibleNav(
  items: NavItem[],
  features: Record<'quizzes' | 'certificates', boolean>,
): NavItem[] {
  return items.filter((item) => item.feature === undefined || features[item.feature]);
}

/** CMS pages live at /p/:slug (docs/ARCHITECTURE.md §10). */
export const pagePath = (slug: string) => `/p/${encodeURIComponent(slug)}`;

export const PUBLIC_NAV: NavItem[] = [
  { label: 'Courses', to: '/courses' },
  { label: 'About', to: pagePath('about') },
  { label: 'Contact', to: '/contact' },
  { label: 'Support', to: '/support' },
];

/** Always in the footer (policy pages are required by the payment gateway). */
export const FOOTER_LINKS: NavItem[] = [
  { label: 'Contact', to: '/contact' },
  { label: 'Privacy policy', to: pagePath('privacy') },
  { label: 'Terms & conditions', to: pagePath('terms') },
  { label: 'Refund policy', to: pagePath('refund-policy') },
];

export const STUDENT_NAV: NavItem[] = [
  { label: 'Overview', to: '/dashboard', icon: LayoutDashboard, end: true },
  { label: 'My courses', to: '/dashboard/courses', icon: BookOpen },
  { label: 'Purchases', to: '/dashboard/purchases', icon: Receipt },
  { label: 'Certificates', to: '/dashboard/certificates', icon: Award, feature: 'certificates' },
  { label: 'Account', to: '/dashboard/profile', icon: User },
  { label: 'Devices', to: '/dashboard/sessions', icon: MonitorSmartphone },
  { label: 'Support', to: '/dashboard/support', icon: LifeBuoy },
];

export const ADMIN_NAV: NavItem[] = [
  { label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true },
  { label: 'Reports', to: '/admin/reports', icon: BarChart3 },
  { label: 'Courses', to: '/admin/courses', icon: BookOpen, group: 'Catalogue' },
  { label: 'Categories', to: '/admin/categories', icon: Tags, group: 'Catalogue' },
  { label: 'Videos', to: '/admin/videos', icon: Video, group: 'Catalogue' },
  { label: 'Orders', to: '/admin/orders', icon: Receipt, group: 'Sales' },
  { label: 'Payments', to: '/admin/payments', icon: CreditCard, group: 'Sales' },
  { label: 'Coupons', to: '/admin/coupons', icon: Tag, group: 'Sales' },
  { label: 'Students', to: '/admin/students', icon: Users, group: 'People' },
  { label: 'Support inbox', to: '/admin/support', icon: LifeBuoy, group: 'People' },
  { label: 'Announcements', to: '/admin/announcements', icon: Megaphone, group: 'People' },
  {
    label: 'Certificates',
    to: '/admin/certificates',
    icon: Award,
    group: 'People',
    feature: 'certificates',
  },
  { label: 'Website content', to: '/admin/content', icon: FileText, group: 'Website' },
  { label: 'Settings', to: '/admin/settings', icon: Settings, group: 'System' },
  { label: 'Audit log', to: '/admin/audit-log', icon: ScrollText, group: 'System' },
];

/** Links in the signed-in user's menu (header). */
export function accountNav(isAdmin: boolean): NavItem[] {
  return [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    ...(isAdmin ? [{ label: 'Admin', to: '/admin', icon: Shield }] : []),
    { label: 'Account', to: '/dashboard/profile', icon: User },
  ];
}
