import express, { Router, type Request } from 'express';
import type { Logger } from 'pino';
import {
  adminCouponListQuerySchema,
  adminOrderExportQuerySchema,
  adminOrderListQuerySchema,
  adminPaymentListQuerySchema,
  checkoutRequestSchema,
  clientPaymentFailureSchema,
  createCouponRequestSchema,
  createRefundRequestSchema,
  mockPayRequestSchema,
  updateCouponRequestSchema,
  verifyPaymentRequestSchema,
  type AdminCoupon,
  type AdminOrderDetail,
  type AdminPayment,
  type CheckoutOrder,
  type CheckoutQuote,
  type CreateOrderResponse,
  type CreateRefundResponse,
  type MockPayResponse,
  type VerifyPaymentResponse,
} from '@avp/shared';
import { authOf, requireAuth, requireVerified } from '../../middleware/auth-guards.js';
import { requestIdOf, sendError } from '../../middleware/error-handler.js';
import { perUserLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { WebhookSignatureError, type PaymentGateway } from '../../providers/payment/index.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { AdminOrdersService } from './admin-orders.service.js';
import type { CheckoutService } from './checkout.service.js';
import type { CouponService } from './coupons.service.js';
import type { PaymentService } from './payments.service.js';

// docs/API.md §6 (checkout), §7 (Razorpay webhook) and §8 (orders, payments, refunds, coupons).

const orderId = (req: Request) => paramId(req, 'orderId', 'Order');
const paymentId = (req: Request) => paramId(req, 'paymentId', 'Payment');
const couponId = (req: Request) => paramId(req, 'couponId', 'Coupon');

export interface CheckoutRouterDeps {
  checkoutService: CheckoutService;
  rateLimit: RateLimitConfig;
  /** Adds POST /checkout/mock-pay (development/test with the mock gateway only). */
  mockGateway: boolean;
}

/** /checkout — every route is scoped to the session user. */
export function createCheckoutRouter({
  checkoutService,
  rateLimit,
  mockGateway,
}: CheckoutRouterDeps): Router {
  const router = Router();

  // Per user, so the quote cannot be used to guess coupon codes at the global API rate.
  router.post(
    '/quote',
    requireAuth,
    perUserLimiter(rateLimit, 'checkout-quote:user', 30),
    async (req, res) => {
      const input = checkoutRequestSchema.parse(req.body);
      const body: { data: CheckoutQuote } = {
        data: await checkoutService.quote(authOf(req), input),
      };
      res.json(body);
    },
  );

  // Buying needs a confirmed email (D7); 10 orders / 10 min per user (SECURITY.md §11).
  router.post(
    '/orders',
    requireVerified,
    perUserLimiter(rateLimit, 'checkout-orders:user'),
    async (req, res) => {
      const input = checkoutRequestSchema.parse(req.body);
      const body: { data: CreateOrderResponse } = {
        data: await checkoutService.createOrder(authOf(req), input, requestMeta(req)),
      };
      res.status(201).json(body);
    },
  );

  router.post('/verify', requireAuth, async (req, res) => {
    const input = verifyPaymentRequestSchema.parse(req.body);
    const body: { data: VerifyPaymentResponse } = {
      data: await checkoutService.verify(authOf(req), input),
    };
    res.json(body);
  });

  router.get('/orders/:orderId', requireAuth, async (req, res) => {
    const body: { data: CheckoutOrder } = {
      data: await checkoutService.getOrder(authOf(req), orderId(req)),
    };
    res.json(body);
  });

  router.post('/orders/:orderId/failure', requireAuth, async (req, res) => {
    const id = orderId(req);
    const report = clientPaymentFailureSchema.parse(req.body ?? {});
    await checkoutService.reportFailure(authOf(req), id, report, requestMeta(req));
    res.status(204).end();
  });

  if (mockGateway) {
    router.post('/mock-pay', requireAuth, async (req, res) => {
      const input = mockPayRequestSchema.parse(req.body);
      const body: { data: MockPayResponse } = {
        data: await checkoutService.mockPay(authOf(req), input),
      };
      res.json(body);
    });
  }

  return router;
}

/** Largest webhook body accepted (Razorpay events are a few KB). */
const WEBHOOK_BODY_LIMIT = '256kb';

/**
 * /webhooks/razorpay — mounted before the JSON parser, session loader and CSRF check: the
 * signature covers the raw body byte-for-byte. 400 for a bad signature; 200 once the event is
 * durably recorded (also for duplicates and ignored events) so Razorpay stops retrying. If
 * processing fails after recording, the error answer (5xx) makes Razorpay deliver it again.
 */
export function createPaymentWebhooksRouter(
  gateway: PaymentGateway,
  paymentService: PaymentService,
  logger: Logger,
): Router {
  const router = Router();
  router.post(
    '/razorpay',
    express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }),
    async (req, res) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      let event;
      try {
        event = gateway.verifyWebhook(
          rawBody,
          req.get('x-razorpay-signature'),
          req.get('x-razorpay-event-id'),
        );
      } catch (err) {
        if (!(err instanceof WebhookSignatureError)) throw err;
        logger.warn({ reason: err.message }, 'webhook.signature_invalid');
        sendError(res, requestIdOf(req), 400, 'VALIDATION_ERROR', 'Invalid webhook signature.');
        return;
      }
      const outcome = await paymentService.handleWebhook(event);
      logger.info(
        { outcome, event: event.event, eventId: event.eventId },
        'Razorpay webhook handled',
      );
      res.json({ data: { received: true } });
    },
  );
  return router;
}

/** /admin/orders */
export function createAdminOrdersRouter(adminOrders: AdminOrdersService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await adminOrders.listOrders(adminOrderListQuerySchema.parse(req.query)));
  });
  router.get('/:orderId', async (req, res) => {
    const body: { data: AdminOrderDetail } = { data: await adminOrders.getOrder(orderId(req)) };
    res.json(body);
  });
  return router;
}

/** /admin/payments */
export function createAdminPaymentsRouter(
  adminOrders: AdminOrdersService,
  paymentService: PaymentService,
): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await adminOrders.listPayments(adminPaymentListQuerySchema.parse(req.query)));
  });
  router.get('/:paymentId', async (req, res) => {
    const body: { data: AdminPayment } = { data: await adminOrders.getPayment(paymentId(req)) };
    res.json(body);
  });
  router.post('/:paymentId/refunds', async (req, res) => {
    const id = paymentId(req);
    const input = createRefundRequestSchema.parse(req.body);
    const { refundId } = await paymentService.requestRefund(
      authOf(req),
      id,
      input,
      requestMeta(req),
    );
    const body: { data: CreateRefundResponse } = {
      data: {
        refund: await adminOrders.getRefund(refundId),
        payment: await adminOrders.getPayment(id),
      },
    };
    res.status(201).json(body);
  });
  router.post('/:paymentId/sync', async (req, res) => {
    const id = paymentId(req);
    await paymentService.syncPayment(authOf(req), id, requestMeta(req));
    const body: { data: AdminPayment } = { data: await adminOrders.getPayment(id) };
    res.json(body);
  });
  return router;
}

/** /admin/coupons */
export function createAdminCouponsRouter(couponService: CouponService): Router {
  const router = Router();
  const couponBody = (data: AdminCoupon): { data: AdminCoupon } => ({ data });
  router.get('/', async (req, res) => {
    res.json(await couponService.list(adminCouponListQuerySchema.parse(req.query)));
  });
  router.post('/', async (req, res) => {
    const input = createCouponRequestSchema.parse(req.body);
    res
      .status(201)
      .json(couponBody(await couponService.create(authOf(req), input, requestMeta(req))));
  });
  router.get('/:couponId', async (req, res) => {
    res.json(couponBody(await couponService.get(couponId(req))));
  });
  router.patch('/:couponId', async (req, res) => {
    const id = couponId(req);
    const input = updateCouponRequestSchema.parse(req.body);
    res.json(couponBody(await couponService.update(authOf(req), id, input, requestMeta(req))));
  });
  router.delete('/:couponId', async (req, res) => {
    await couponService.remove(authOf(req), couponId(req), requestMeta(req));
    res.status(204).end();
  });
  return router;
}

/** /admin/exports */
export function createAdminExportsRouter(adminOrders: AdminOrdersService): Router {
  const router = Router();
  router.get('/orders.csv', async (req, res) => {
    const query = adminOrderExportQuerySchema.parse(req.query);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="orders-${stamp}.csv"`);
    await adminOrders.exportOrdersCsv(authOf(req), query, res, requestMeta(req));
    res.end();
  });
  return router;
}
