const { JsonRepository } = require('./json-repository');
const { PostgresRepository } = require('./postgres-repository');

async function createRepository(config) {
  const shouldUsePostgres = config.dbProvider === 'postgres' || (!config.dbProvider && Boolean(config.databaseUrl));

  const repository = shouldUsePostgres
    ? new PostgresRepository({
        databaseUrl: config.databaseUrl,
        autoMigrate: config.autoMigrate,
        databaseSslRootCert: config.databaseSslRootCert,
        databaseSslRejectUnauthorized: config.databaseSslRejectUnauthorized,
        appEnv: config.appEnv
      })
    : new JsonRepository(config.dataFile, { seedFilePath: config.seedDataFile });

  await repository.init();
  return repository;
}

module.exports = {
  createRepository
};
