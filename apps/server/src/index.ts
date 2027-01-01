import { createApp } from './app.js';
import { envConfig } from './config.js';

async function main(): Promise<void> {
  const ctx = await createApp();

  const shutdown = async () => {
    ctx.monitor.stop();
    await ctx.app.close();
    ctx.db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await ctx.app.listen({ port: envConfig.port, host: envConfig.host });
  console.log(`Bookdrop server listening on http://${envConfig.host}:${envConfig.port}`);
  console.log(`SQLite database: ${ctx.db.dbPath}`);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
