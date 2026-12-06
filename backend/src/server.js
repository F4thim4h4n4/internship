'use strict';

/**
 * @file backend/src/server.js
 * @description Production server bootstrapper loading environment config,
 * connecting MongoDB, starting Express HTTP server, and handling graceful shutdown.
 */

const { loadEnvConfig } = require('./config/env');
const { connectDatabase, disconnectDatabase } = require('./config/database');
const { logger } = require('./config/logger');
const app = require('./app');

async function startServer() {
  const config = loadEnvConfig();

  await connectDatabase({
    uri: config.mongoUri,
    dbName: config.dbName,
    logger,
  });

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info(`Kottakkal backend server listening on port ${config.port} (${config.nodeEnv}).`);
  });

  const shutdown = async (signal) => {
    logger.warn(`${signal} received. Starting graceful shutdown...`);
    server.close(async () => {
      try {
        await disconnectDatabase();
        logger.info('HTTP server and MongoDB connection closed cleanly.');
        process.exit(0);
      } catch (err) {
        logger.error('Error during graceful shutdown', { errorMessage: err.message });
        process.exit(1);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled Promise Rejection', {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught Exception', {
      errorMessage: err.message,
      stack: err.stack,
    });
    process.exit(1);
  });

  return server;
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.error(`Server startup aborted: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { startServer };
