// Must be the first import: ES module imports are hoisted and evaluated in order,
// so a later `dotenv.config()` call would run after every other module had already
// read process.env (silently falling back to hard-coded defaults).
import 'dotenv/config';

import http from 'http';
import app from './app.js';
import { logger } from './utils/logger.js';
import { assertJwtConfigured } from './utils/jwt.js';
import { connectDB } from './config/db.js';
import { connectRedis, redis } from './config/redis.js';
import { initRealtime, closeRealtime } from './realtime/index.js';
import { setupProcessHandlers } from './exceptions/processHandlers.js';
import { startScheduleWorker, closeScheduler } from './modules/jobs/jobs.scheduler.js';
import { startJobRun } from './modules/jobs/jobs.service.js';

const PORT = parseInt(process.env.PORT || '5000', 10);

const startServer = async () => {
  try {
    // Refuse to start without a real signing secret (never fall back to a known value)
    assertJwtConfigured();

    // Attempt connections (log warnings if databases are not yet started)
    try {
      await connectDB();
    } catch (dbErr) {
      logger.warn('Server starting without immediate MongoDB connection (is Docker running?)');
    }

    try {
      await connectRedis();
    } catch (redisErr) {
      logger.warn('Server starting without immediate Redis connection (is Docker running?)');
    }

    const httpServer = http.createServer(app);

    try {
      await initRealtime(httpServer);
    } catch (realtimeErr) {
      logger.warn({ err: realtimeErr?.message }, 'Realtime Socket.io initialization deferred or degraded');
    }

    try {
      startScheduleWorker({ startRun: startJobRun });
    } catch (schedErr) {
      logger.warn({ err: schedErr?.message }, 'Scheduled runs are unavailable');
    }

    httpServer.listen(PORT, () => {
      logger.info(`Server running on port ${PORT} in ${process.env.NODE_ENV || 'development'} mode`);
    });

    setupProcessHandlers(httpServer, { closeRealtime });

    const shutdown = async (signal) => {
      logger.info(`${signal} received: closing HTTP server and connections`);
      try {
        await closeRealtime();
      } catch (_) {}
      try {
        await closeScheduler();
      } catch (_) {}
      httpServer.close(async () => {
        try {
          await redis.quit();
        } catch (_) {}
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error({ err: error.message }, 'Failed to start server');
    process.exit(1);
  }
};

startServer();
