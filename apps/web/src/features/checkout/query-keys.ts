export const checkoutKeys = {
  all: ['checkout'] as const,
  quote: (courseId: string) => ['checkout', 'quote', courseId] as const,
  order: (orderId: string) => ['checkout', 'order', orderId] as const,
};
