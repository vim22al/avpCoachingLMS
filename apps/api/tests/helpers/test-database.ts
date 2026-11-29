// Integration tests use a separate database (created by docker/mysql-init) so dev data is never touched.
// 127.0.0.1, not localhost: Docker publishes MySQL on IPv4 only, and on Windows localhost tries
// ::1 first, where another local MySQL (e.g. XAMPP) may be listening.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'mysql://lms:lms_dev_only@127.0.0.1:3306/lms_test';
