const express = require('express');
const { createApiRouter } = require('./routes/api');
const { validateAppConfig } = require('./config');

function createApp({ repository, config, verifyIdToken, openAiClient }) {
  const { allowedOrigins } = validateAppConfig(config);
  const app = express();

  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    res.setHeader('Vary', 'Origin');

    if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    } else if (config.appEnv !== 'production' && allowedOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }

    return next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', async (_req, res) => {
    const storage = await repository.health();
    res.json({
      status: 'ok',
      service: 'lock-and-earn-api',
      storage,
      timestamp: new Date().toISOString()
    });
  });

  app.use('/api', createApiRouter({ repository, config, verifyIdToken, openAiClient }));

  return app;
}

module.exports = {
  createApp
};
