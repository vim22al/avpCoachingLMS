// DEVELOPMENT ONLY seed. Creates default settings and sample categories.
// No users, courses or orders are created here; create the admin account with `npm run admin:create`.
import { loadEnvFile } from '../src/config/load-env.js';
import { createPrismaClient } from '../src/lib/prisma.js';

loadEnvFile();

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the development seed with NODE_ENV=production.');
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const prisma = createPrismaClient({ DATABASE_URL: databaseUrl, DATABASE_CONNECTION_LIMIT: 2 });

const DEFAULT_SETTINGS: Record<string, unknown> = {
  'auth.deviceLimit': 2,
  'learning.completionThresholdPercent': 90,
  'refunds.revokeEnrollmentOnFullRefund': true,
  'features.quizzes': false,
  'features.certificates': false,
  'features.assignments': false,
};

// Empty, unpublished policy pages for the admin to fill in (docs/DATABASE.md §7).
const DEFAULT_PAGES = [
  { slug: 'about', title: 'About us' },
  { slug: 'contact', title: 'Contact us' },
  { slug: 'privacy', title: 'Privacy policy' },
  { slug: 'terms', title: 'Terms of use' },
  { slug: 'refund-policy', title: 'Refund policy' },
];

const SAMPLE_CATEGORIES = [
  { name: 'Programming', slug: 'programming', position: 0 },
  { name: 'Web Development', slug: 'web-development', position: 1 },
  { name: 'Career Skills', slug: 'career-skills', position: 2 },
];

async function main(): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.siteSetting.upsert({
      where: { key },
      update: {},
      create: { key, value: value as never },
    });
  }
  for (const page of DEFAULT_PAGES) {
    await prisma.pageContent.upsert({
      where: { slug: page.slug },
      update: {},
      create: { ...page, bodyHtml: '', isPublished: false },
    });
  }
  for (const category of SAMPLE_CATEGORIES) {
    await prisma.courseCategory.upsert({
      where: { slug: category.slug },
      update: {},
      create: category,
    });
  }
  console.log(
    `Seeded ${Object.keys(DEFAULT_SETTINGS).length} settings, ${DEFAULT_PAGES.length} pages and ${SAMPLE_CATEGORIES.length} categories.`,
  );
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
