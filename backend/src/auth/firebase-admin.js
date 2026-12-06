const { cert, getApps, initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

function hasFirebaseAdminCredentials(config) {
  return Boolean(
    config.firebaseServiceAccountJson ||
      (config.firebaseProjectId && config.firebaseClientEmail && config.firebasePrivateKey) ||
      config.googleApplicationCredentials
  );
}

function getOrInitFirebaseAuth(config) {
  if (!hasFirebaseAdminCredentials(config)) {
    const err = new Error('Firebase Admin verification is not configured.');
    err.code = 'AUTH_NOT_CONFIGURED';
    throw err;
  }

  const existing = getApps();
  let app;

  if (existing.length > 0) {
    app = existing[0];
  } else if (config.firebaseServiceAccountJson) {
    const parsed = JSON.parse(config.firebaseServiceAccountJson);
    app = initializeApp({
      credential: cert(parsed),
      projectId: parsed.project_id || config.firebaseProjectId || undefined
    });
  } else if (config.firebaseProjectId && config.firebaseClientEmail && config.firebasePrivateKey) {
    app = initializeApp({
      credential: cert({
        projectId: config.firebaseProjectId,
        clientEmail: config.firebaseClientEmail,
        privateKey: config.firebasePrivateKey
      }),
      projectId: config.firebaseProjectId
    });
  } else {
    app = initializeApp({
      credential: applicationDefault(),
      projectId: config.firebaseProjectId || undefined
    });
  }

  return getAuth(app);
}

function createFirebaseTokenVerifier(config) {
  return async function verifyIdToken(idToken) {
    const auth = getOrInitFirebaseAuth(config);
    const decoded = await auth.verifyIdToken(idToken, true);
    if (!decoded || !decoded.uid) {
      throw new Error('Token payload missing uid');
    }
    return {
      uid: decoded.uid,
      email: decoded.email || null
    };
  };
}

function createAuthMiddleware(verifyIdToken) {
  return async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const verified = await verifyIdToken(token);
      if (!verified || !verified.uid) {
        return res.status(401).json({ error: 'Invalid authentication token' });
      }
      req.auth = {
        uid: verified.uid,
        email: verified.email || null
      };
      return next();
    } catch (error) {
      if (error && error.code === 'AUTH_NOT_CONFIGURED') {
        return res.status(503).json({ error: 'Server authentication verifier is not configured' });
      }
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
  };
}

module.exports = {
  createAuthMiddleware,
  createFirebaseTokenVerifier,
  hasFirebaseAdminCredentials
};
