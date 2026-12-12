import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    global._postgresPool.on('error', (err: Error & { code?: string }) => {
      const msg = err?.message || String(err);
      const code = err?.code || '';
      const isTransientIdleDisconnect =
        /connection terminated unexpectedly|econnreset|etimedout|epipe|server closed the connection/i.test(msg) ||
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === 'EPIPE' ||
        code === '57P01' ||
        code === '57P02' ||
        code === '57P03';

      if (isTransientIdleDisconnect) {
        // pg.Pool automatically evicts the closed idle client and reconnects on the next query.
        console.warn(`[SQL Pool] Idle client disconnected (${msg}); pool will reconnect automatically.`);
        return;
      }

      console.error(`[SQL Pool] Unexpected pool client error: ${msg}`);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });
export { pool };
