import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Integration tests start a real RabbitMQ container, which needs time.
  test: { testTimeout: 60_000, hookTimeout: 120_000 },
});
