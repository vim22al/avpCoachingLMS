-- Phase 10 (non-destructive: new columns with defaults, a new table, new indexes).

-- Announcement opt-out (students choose on their profile).
ALTER TABLE `users` ADD COLUMN `announcementEmails` BOOLEAN NOT NULL DEFAULT true;

-- Quiz questions: single or multiple correct options.
ALTER TABLE `quiz_questions` ADD COLUMN `type` ENUM('SINGLE', 'MULTIPLE') NOT NULL DEFAULT 'SINGLE';

-- One answer row per chosen option. The new unique index is created first so the
-- quiz_answers.attemptId foreign key always has an index; then the old one is dropped.
CREATE UNIQUE INDEX `quiz_answers_attemptId_questionId_optionId_key` ON `quiz_answers`(`attemptId`, `questionId`, `optionId`);
DROP INDEX `quiz_answers_attemptId_questionId_key` ON `quiz_answers`;

-- Outbox de-duplication (expiry reminders, announcement recipients, enrollment confirmations).
ALTER TABLE `notifications` ADD COLUMN `dedupeKey` VARCHAR(191) NULL;
CREATE UNIQUE INDEX `notifications_dedupeKey_key` ON `notifications`(`dedupeKey`);

-- Admin announcements.
CREATE TABLE `announcements` (
    `id` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `bodyHtml` MEDIUMTEXT NOT NULL,
    `bodyText` MEDIUMTEXT NOT NULL,
    `courseId` VARCHAR(191) NULL,
    `recipientCount` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `announcements_createdAt_idx`(`createdAt`),
    INDEX `announcements_courseId_idx`(`courseId`),
    INDEX `announcements_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `announcements` ADD CONSTRAINT `announcements_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `announcements` ADD CONSTRAINT `announcements_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Report indexes (range scans by the PRD §5 timestamps).
CREATE INDEX `orders_paidAt_idx` ON `orders`(`paidAt`);
CREATE INDEX `payments_capturedAt_idx` ON `payments`(`capturedAt`);
CREATE INDEX `enrollments_enrolledAt_idx` ON `enrollments`(`enrolledAt`);
CREATE INDEX `lesson_progress_updatedAt_idx` ON `lesson_progress`(`updatedAt`);
CREATE INDEX `lesson_progress_completedAt_idx` ON `lesson_progress`(`completedAt`);
