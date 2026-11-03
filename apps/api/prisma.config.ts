import { defineConfig } from 'prisma/config';
import { loadEnvFile } from './src/config/load-env.js';

loadEnvFile();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  // Read lazily so `prisma generate` works without a database; migrate commands fail clearly if unset.
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
