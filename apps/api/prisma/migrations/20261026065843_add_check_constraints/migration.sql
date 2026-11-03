-- Database-level guards for money and percentage values (docs/DATABASE.md §5).
-- Prisma cannot express CHECK constraints, so they live in this hand-written migration.
-- Services validate the same rules first and return friendly errors; these are the last line of defence.

ALTER TABLE `courses`
  ADD CONSTRAINT `chk_courses_price` CHECK (`pricePaise` >= 0),
  ADD CONSTRAINT `chk_courses_sale_price` CHECK (`salePricePaise` IS NULL OR (`salePricePaise` >= 0 AND `salePricePaise` < `pricePaise`)),
  ADD CONSTRAINT `chk_courses_access_days` CHECK (`accessDays` IS NULL OR `accessDays` > 0);

ALTER TABLE `orders`
  ADD CONSTRAINT `chk_orders_amounts` CHECK (`subtotalPaise` >= 0 AND `discountPaise` >= 0 AND `totalPaise` >= 0 AND `totalPaise` = `subtotalPaise` - `discountPaise`);

ALTER TABLE `order_items`
  ADD CONSTRAINT `chk_order_items_amounts` CHECK (`unitPricePaise` >= 0 AND `discountPaise` >= 0 AND `finalPricePaise` >= 0 AND `finalPricePaise` = `unitPricePaise` - `discountPaise`);

ALTER TABLE `payments`
  ADD CONSTRAINT `chk_payments_amounts` CHECK (`amountPaise` >= 0 AND `amountRefundedPaise` >= 0 AND `amountRefundedPaise` <= `amountPaise`);

ALTER TABLE `refunds`
  ADD CONSTRAINT `chk_refunds_amount` CHECK (`amountPaise` > 0);

ALTER TABLE `coupons`
  ADD CONSTRAINT `chk_coupons_percent` CHECK (`percentOff` IS NULL OR (`percentOff` BETWEEN 1 AND 100)),
  ADD CONSTRAINT `chk_coupons_amounts` CHECK ((`amountOffPaise` IS NULL OR `amountOffPaise` > 0) AND (`maxDiscountPaise` IS NULL OR `maxDiscountPaise` > 0) AND `minOrderPaise` >= 0),
  ADD CONSTRAINT `chk_coupons_limits` CHECK ((`maxRedemptions` IS NULL OR `maxRedemptions` > 0) AND `perUserLimit` > 0 AND `redeemedCount` >= 0),
  ADD CONSTRAINT `chk_coupons_type_value` CHECK ((`type` = 'PERCENT' AND `percentOff` IS NOT NULL AND `amountOffPaise` IS NULL) OR (`type` = 'FIXED' AND `amountOffPaise` IS NOT NULL AND `percentOff` IS NULL));

ALTER TABLE `coupon_redemptions`
  ADD CONSTRAINT `chk_coupon_redemptions_discount` CHECK (`discountPaise` >= 0);

ALTER TABLE `lesson_progress`
  ADD CONSTRAINT `chk_lesson_progress_seconds` CHECK (`positionSeconds` >= 0 AND `furthestSeconds` >= 0 AND `watchedSeconds` >= 0);

ALTER TABLE `quizzes`
  ADD CONSTRAINT `chk_quizzes_passing` CHECK (`passingPercent` BETWEEN 0 AND 100 AND (`maxAttempts` IS NULL OR `maxAttempts` > 0));

ALTER TABLE `testimonials`
  ADD CONSTRAINT `chk_testimonials_rating` CHECK (`rating` IS NULL OR (`rating` BETWEEN 1 AND 5));
