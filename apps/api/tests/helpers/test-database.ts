// Integration tests use a separate database (created by docker/mysql-init) so dev data is never touched.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'mysql://lms:lms_dev_only@localhost:3306/lms_test';
