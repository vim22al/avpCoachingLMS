export const siteKeys = {
  site: ['site'] as const,
  page: (slug: string) => ['site', 'pages', slug] as const,
  testimonials: (courseId?: string) => ['site', 'testimonials', courseId ?? 'all'] as const,
};
