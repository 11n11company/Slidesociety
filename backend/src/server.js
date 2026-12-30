import app from './app.js';
import { env, validateEnv } from './config/env.js';
import { checkDatabaseConnection, prisma } from './config/db.js';
import { logger } from './utils/logger.js';
import { expireStaleReservations } from './services/inventoryReservation.service.js';
import { attachWebSocketServer, broadcastRealtime } from './utils/realtime.js';
import { isR2Configured } from './services/r2Storage.service.js';
import { migrateInlineProductImagesToR2 } from './utils/migrateImagesToR2.js';

async function startServer() {
  logger.info(`Starting Slidesociety Backend in [${env.NODE_ENV}] mode...`);

  // Validate critical environment variables
  validateEnv();

  // Verify database connection status
  await checkDatabaseConnection();

  // Safe idempotent schema ensure for optional offer pricing column
  if (prisma) {
    try {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "originalPriceInr" DECIMAL(12, 2);'
      );
    } catch (err) {
      logger.warn(`Schema check for Product.originalPriceInr skipped: ${err.message}`);
    }
  }

  const server = app.listen(env.PORT, () => {
    logger.info(`========================================================`);
    logger.info(`Slidesociety Backend API Server is running!`);
    logger.info(`URL: http://localhost:${env.PORT}`);
    logger.info(`Health Check: http://localhost:${env.PORT}/api/health`);
    logger.info(`Products API: http://localhost:${env.PORT}/api/v1/products`);
    logger.info(`Categories API: http://localhost:${env.PORT}/api/v1/categories`);
    logger.info(`Allowed CORS Origin: ${env.CORS_ORIGIN}`);
    logger.info(`========================================================`);
  });

  attachWebSocketServer(server);

  // One-time background migration: move any remaining inline base64 images from PostgreSQL to Cloudflare R2
  if (isR2Configured()) {
    logger.info('Cloudflare R2 storage configured — checking for inline product images to migrate...');
    setTimeout(() => {
      migrateInlineProductImagesToR2()
        .then((res) => {
          if (res.productsMigrated > 0) {
            broadcastRealtime('products:updated', { reason: 'r2_migration' });
          }
        })
        .catch((err) => {
          logger.error(`[R2 Migration] Background migration error: ${err.message}`);
        });
    }, 5000).unref();
  }

  // Background Job: Expire Stale Stock Reservations
  const cleanupTimer = setInterval(async () => {
    try {
      const expiredCount = await expireStaleReservations();
      if (expiredCount > 0) {
        logger.info(`Automated cleanup: Released ${expiredCount} expired stock reservation(s).`);
        broadcastRealtime('products:updated', { reason: 'reservation_expired' });
      }
    } catch (err) {
      logger.error(`Automated reservation cleanup error: ${err.message}`);
    }
  }, env.RESERVATION_CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();

  // Graceful shutdown handling
  const shutdown = async (signal) => {
    logger.info(`Received ${signal}. Gracefully shutting down Express server...`);
    server.close(async () => {
      logger.info('HTTP server closed.');
      if (prisma) {
        await prisma.$disconnect();
        logger.info('Prisma database client disconnected.');
      }
      process.exit(0);
    });

    // Force exit after 10s if graceful shutdown hangs
    setTimeout(() => {
      logger.error('Forced shutdown due to timeout.');
      process.exit(1);
    }, 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((error) => {
  logger.error('Critical failure during server startup:', error);
  process.exit(1);
});

