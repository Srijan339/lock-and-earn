const { createAppConfig } = require('./src/config');
const { createRepository } = require('./src/repositories');
const { createApp } = require('./src/app');

async function startServer() {
  const config = createAppConfig();
  const repository = await createRepository(config);
  const app = createApp({ repository, config });

  app.listen(config.port, () => {
    console.log(`Lock & Earn API listening on http://localhost:${config.port}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start Lock & Earn API', error);
  process.exit(1);
});
