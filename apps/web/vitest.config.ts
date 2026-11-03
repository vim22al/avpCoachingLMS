import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    css: false,
    // Interaction-heavy tests (dialogs, uploads, player) pass in ~1 s but went past the 5 s
    // default when the machine was busy (e.g. API tests running at the same time).
    testTimeout: 20_000,
  },
});
