export const studentKeys = {
  all: ['student'] as const,
  dashboard: ['student', 'dashboard'] as const,
  courses: ['student', 'courses'] as const,
  orders: (page: number) => ['student', 'orders', page] as const,
  tickets: ['student', 'tickets'] as const,
  ticketList: (page: number) => ['student', 'tickets', 'list', page] as const,
  ticket: (ticketId: string) => ['student', 'tickets', 'detail', ticketId] as const,
};
