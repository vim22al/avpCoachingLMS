import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    // Test files share lms_test (e.g. the create-admin tests need "no admin exists"),
    // so they run one at a time.
    fileParallelism: false,
    // Course/curriculum tests chain many requests, each a few committed transactions; MySQL in
    // Docker Desktop (Windows/macOS) can take ~100 ms per commit.
    testTimeout: 30_000,
    // Fixture hooks (beforeAll/afterAll) create users, sign them in (Argon2) and build courses;
    // under load they can pass vitest's 10 s default, so they get the same budget as tests.
    hookTimeout: 30_000,
  },
});
