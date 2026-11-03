-- DEVELOPMENT ONLY. Runs once when the MySQL container volume is first created.
-- Creates the test database and lets the dev user create Prisma's temporary shadow databases.
-- Production must use separate least-privilege users (see docs/SECURITY.md §12).
CREATE DATABASE IF NOT EXISTS lms_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON *.* TO 'lms'@'%';
FLUSH PRIVILEGES;
