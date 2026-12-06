const fs = require('node:fs');
const crypto = require('node:crypto');

const LOCAL_POSTGRES_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const INSECURE_SSL_MODES = new Set(['disable', 'allow', 'prefer', 'no-verify']);
const TLS_REQUIRED_SSL_MODES = new Set(['require', 'verify-ca', 'verify-full']);
const PRIVATE_KEY_PEM_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const CERT_BLOCK_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

function isLocalPostgresHost(hostname) {
  return LOCAL_POSTGRES_HOSTS.has(String(hostname || '').trim().toLowerCase());
}

function validatePemCertificates(pemContent, sourceLabel) {
  if (PRIVATE_KEY_PEM_PATTERN.test(pemContent)) {
    throw new Error(`${sourceLabel} must not contain a private key; provide only public CA certificate(s).`);
  }

  const certBlocks = pemContent.match(CERT_BLOCK_PATTERN);
  if (!certBlocks || certBlocks.length === 0) {
    throw new Error(`${sourceLabel} must contain valid PEM certificate(s) (BEGIN CERTIFICATE).`);
  }

  for (const block of certBlocks) {
    try {
      // Validate DER/X.509 structure so malformed or truncated PEMs fail immediately.
      new crypto.X509Certificate(block);
    } catch (error) {
      throw new Error(`${sourceLabel} contains an invalid X.509 PEM certificate: ${error.message}`);
    }
  }

  return pemContent.trim();
}

function loadAndValidateRootCert(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }

  const trimmed = String(rawValue).trim();
  if (!trimmed) {
    return null;
  }

  if (PRIVATE_KEY_PEM_PATTERN.test(trimmed)) {
    throw new Error('DATABASE_SSL_ROOT_CERT must not contain a private key; provide only public CA certificate(s).');
  }

  if (trimmed.includes('-----BEGIN CERTIFICATE-----')) {
    const normalizedPem = trimmed.replace(/\\n/g, '\n');
    return validatePemCertificates(normalizedPem, 'DATABASE_SSL_ROOT_CERT');
  }

  if (!fs.existsSync(trimmed)) {
    throw new Error(
      'DATABASE_SSL_ROOT_CERT must be a valid PEM certificate string or an existing readable PEM file path.'
    );
  }

  let fileContent;
  try {
    fileContent = fs.readFileSync(trimmed, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read DATABASE_SSL_ROOT_CERT file "${trimmed}": ${error.message}`);
  }

  return validatePemCertificates(fileContent, `DATABASE_SSL_ROOT_CERT file "${trimmed}"`);
}

function resolvePostgresConnectionConfig({
  databaseUrl,
  databaseSslRootCert = '',
  databaseSslRejectUnauthorized,
  appEnv = 'development',
  logger = console
}) {
  if (!databaseUrl || !String(databaseUrl).trim()) {
    throw new Error('DATABASE_URL is required when using PostgreSQL.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  const sslmode = (parsedUrl.searchParams.get('sslmode') || '').trim().toLowerCase();
  const isLocal = isLocalPostgresHost(parsedUrl.hostname);
  const insecureOverride =
    databaseSslRejectUnauthorized === false || databaseSslRejectUnauthorized === 'false';

  if (!isLocal && sslmode && INSECURE_SSL_MODES.has(sslmode) && !insecureOverride) {
    throw new Error(
      `Insecure sslmode="${sslmode}" in DATABASE_URL is not permitted for non-local PostgreSQL connections unless DATABASE_SSL_REJECT_UNAUTHORIZED=false is explicitly set.`
    );
  }

  const ca = loadAndValidateRootCert(databaseSslRootCert);

  // Strip URL SSL query parameters so pg-connection-string cannot override the explicit Pool ssl object.
  for (const param of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) {
    parsedUrl.searchParams.delete(param);
  }
  const sanitizedConnectionString = parsedUrl.toString();

  const tlsRequestedByUrl = TLS_REQUIRED_SSL_MODES.has(sslmode);
  const useTls = !isLocal || tlsRequestedByUrl || Boolean(ca);

  if (!useTls) {
    return {
      connectionString: sanitizedConnectionString,
      ssl: false,
      warning: null
    };
  }

  const rejectUnauthorized = !insecureOverride;
  let warning = null;

  if (!rejectUnauthorized) {
    warning = `[SECURITY WARNING] PostgreSQL TLS certificate verification is disabled (DATABASE_SSL_REJECT_UNAUTHORIZED=false)${
      appEnv === 'production' ? ' in production' : ''
    }. Server certificates will NOT be verified.`;
    logger.warn(warning);
  }

  const ssl = { rejectUnauthorized };
  if (ca) {
    ssl.ca = ca;
  }

  return {
    connectionString: sanitizedConnectionString,
    ssl,
    warning
  };
}

module.exports = {
  isLocalPostgresHost,
  loadAndValidateRootCert,
  resolvePostgresConnectionConfig
};
