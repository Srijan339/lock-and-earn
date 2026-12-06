const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createAppConfig } = require('../src/config');
const { PostgresRepository } = require('../src/repositories/postgres-repository');
const { resolvePostgresConnectionConfig } = require('../src/repositories/postgres-ssl');

function resolveOpenSslBinary() {
  const candidates = ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function generateEphemeralTestCert() {
  const opensslBin = resolveOpenSslBinary();
  if (!opensslBin) {
    throw new Error('OpenSSL binary is required to generate ephemeral test certificates.');
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-and-earn-tls-test-'));
  const keyPath = path.join(tmpDir, 'ca.key');
  const certPath = path.join(tmpDir, 'ca.pem');
  execFileSync(
    opensslBin,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1'
    ],
    { stdio: 'ignore' }
  );
  return {
    tmpDir,
    keyPem: fs.readFileSync(keyPath, 'utf8'),
    certPem: fs.readFileSync(certPath, 'utf8'),
    certPath
  };
}

test('TLS-UNIT-1: Local PostgreSQL URL does not require TLS by default', () => {
  for (const url of [
    'postgres://lock_and_earn_app:pw@127.0.0.1:5433/lock_and_earn',
    'postgres://lock_and_earn_app:pw@localhost:5432/lock_and_earn'
  ]) {
    const resolved = resolvePostgresConnectionConfig({ databaseUrl: url });
    assert.equal(resolved.ssl, false);
    assert.equal(resolved.warning, null);
  }
});

test('TLS-UNIT-2: Remote PostgreSQL URL enables certificate verification (rejectUnauthorized: true)', () => {
  for (const url of [
    'postgres://user:pw@db.render.internal:5432/lock_and_earn',
    'postgres://postgres@db.example.com:5432/lock_and_earn',
    'postgres://user:pw@db.example.com:5432/lock_and_earn?sslmode=require'
  ]) {
    const resolved = resolvePostgresConnectionConfig({ databaseUrl: url });
    assert.deepEqual(resolved.ssl, { rejectUnauthorized: true });
    assert.equal(resolved.warning, null);
    assert.equal(new URL(resolved.connectionString).searchParams.has('sslmode'), false);
  }
});

test('TLS-UNIT-3: Conflicting insecure sslmode in remote DATABASE_URL fails unless explicitly overridden', () => {
  for (const mode of ['disable', 'no-verify', 'allow', 'prefer']) {
    assert.throws(
      () =>
        resolvePostgresConnectionConfig({
          databaseUrl: `postgres://user:pw@db.example.com:5432/lock_and_earn?sslmode=${mode}`
        }),
      /Insecure sslmode/
    );
  }
});

test('TLS-UNIT-4: Valid custom CA (inline escaped PEM and file path) is passed to pg ssl.ca', () => {
  const { tmpDir, certPem, certPath } = generateEphemeralTestCert();
  try {
    const inlineEscaped = certPem.replace(/\r?\n/g, '\\n');
    const fromInline = resolvePostgresConnectionConfig({
      databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
      databaseSslRootCert: inlineEscaped
    });
    assert.equal(fromInline.ssl.rejectUnauthorized, true);
    assert.ok(fromInline.ssl.ca.includes('-----BEGIN CERTIFICATE-----'));

    const fromFile = resolvePostgresConnectionConfig({
      databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
      databaseSslRootCert: certPath
    });
    assert.equal(fromFile.ssl.rejectUnauthorized, true);
    assert.ok(fromFile.ssl.ca.includes('-----BEGIN CERTIFICATE-----'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TLS-UNIT-5: Missing or empty custom CA does not disable default verification', () => {
  for (const emptyVal of [undefined, '', '   ']) {
    const resolved = resolvePostgresConnectionConfig({
      databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
      databaseSslRootCert: emptyVal
    });
    assert.deepEqual(resolved.ssl, { rejectUnauthorized: true });
    assert.equal('ca' in resolved.ssl, false);
  }
});

test('TLS-UNIT-6: Invalid CA configuration fails clearly (malformed PEM, missing path, or private key)', () => {
  const { tmpDir, keyPem } = generateEphemeralTestCert();
  try {
    assert.throws(
      () =>
        resolvePostgresConnectionConfig({
          databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
          databaseSslRootCert: 'not-a-valid-cert-or-path'
        }),
      /DATABASE_SSL_ROOT_CERT/
    );

    assert.throws(
      () =>
        resolvePostgresConnectionConfig({
          databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
          databaseSslRootCert: '-----BEGIN CERTIFICATE-----\nINVALIDBASE64\n-----END CERTIFICATE-----'
        }),
      /invalid X\.509 PEM certificate/
    );

    assert.throws(
      () =>
        resolvePostgresConnectionConfig({
          databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
          databaseSslRootCert: keyPem
        }),
      /must not contain a private key/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TLS-UNIT-7 & 8: Insecure override is opt-in only and emits prominent production startup warning', () => {
  for (const nonFalseValue of [undefined, 'true', '1', 'yes']) {
    const warnings = [];
    const resolved = resolvePostgresConnectionConfig({
      databaseUrl: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
      databaseSslRejectUnauthorized: nonFalseValue,
      appEnv: 'production',
      logger: { warn: (msg) => warnings.push(msg) }
    });
    assert.equal(resolved.ssl.rejectUnauthorized, true);
    assert.equal(warnings.length, 0);
  }

  const warnings = [];
  const cfg = createAppConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://user:pw@db.example.com:5432/lock_and_earn',
    DATABASE_SSL_REJECT_UNAUTHORIZED: 'false'
  });
  const resolved = resolvePostgresConnectionConfig({
    databaseUrl: cfg.databaseUrl,
    databaseSslRootCert: cfg.databaseSslRootCert,
    databaseSslRejectUnauthorized: cfg.databaseSslRejectUnauthorized,
    appEnv: cfg.appEnv,
    logger: { warn: (msg) => warnings.push(msg) }
  });

  assert.equal(resolved.ssl.rejectUnauthorized, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\[SECURITY WARNING\].*in production/);
});

const TEST_TLS_DB_URL = process.env.TEST_TLS_DATABASE_URL || '';
const TEST_TLS_CA_CERT = process.env.TEST_TLS_CA_CERT || '';

test(
  'TLS-INT: Real TLS-enabled PostgreSQL rejects untrusted certificate and succeeds with valid custom CA',
  { skip: !TEST_TLS_DB_URL || !TEST_TLS_CA_CERT ? 'TEST_TLS_DATABASE_URL / TEST_TLS_CA_CERT not set' : false },
  async () => {
    const untrustedRepo = new PostgresRepository({
      databaseUrl: `${TEST_TLS_DB_URL}${TEST_TLS_DB_URL.includes('?') ? '&' : '?'}sslmode=verify-full`,
      autoMigrate: false,
      databaseSslRootCert: ''
    });

    try {
      await assert.rejects(
        () => untrustedRepo.health(),
        (err) => /self[- ]signed|unable to verify|certificate/i.test(err.message)
      );
    } finally {
      await untrustedRepo.pool.end();
    }

    const trustedRepo = new PostgresRepository({
      databaseUrl: TEST_TLS_DB_URL,
      autoMigrate: false,
      databaseSslRootCert: TEST_TLS_CA_CERT
    });

    try {
      const health = await trustedRepo.health();
      assert.equal(health.provider, 'postgres');
      assert.ok(health.database);
    } finally {
      await trustedRepo.pool.end();
    }
  }
);
