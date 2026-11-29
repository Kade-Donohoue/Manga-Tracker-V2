import { settings } from './settings';
import IORedis from 'ioredis';
import { onShutdown } from './lifecycle';

export const connection = new IORedis({
  host: settings.redis.host,
  port: settings.redis.port,
  // ioredis only warns if Redis has no password set
  password: settings.redis.password || undefined,

  maxRetriesPerRequest: null,
  enableReadyCheck: false,

  connectionName: 'bullmq:shared',
});

// Every queue, worker and flow producer shares this connection and adds a listener to it
connection.setMaxListeners(100);

// Registered first, so it closes last
onShutdown('redis', () => connection.quit());
