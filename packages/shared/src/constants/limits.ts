export const API_BASE_PATH = '/api/v1';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/** Highest `?page=` accepted (keeps OFFSET small and safe; deeper pages need filters). */
export const MAX_PAGE = 10_000;

export const DEFAULT_CURRENCY = 'INR';

/**
 * The smallest amount the gateway accepts for INR (Razorpay: 100 paise = ₹1). A course price
 * is 0 (free) or at least this, or it could be neither bought nor enrolled in for free.
 */
export const MIN_GATEWAY_AMOUNT_PAISE = 100;
