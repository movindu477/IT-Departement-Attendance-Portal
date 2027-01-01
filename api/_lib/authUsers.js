// api/_lib/authUsers.js
// -----------------------------------------------------------------
//  Lists Firebase Auth users for the reminder emails through the Identity
//  Toolkit REST API (accounts:batchGet).
//
//  Self-contained on purpose: it signs its own service-account JWT with
//  node:crypto and exchanges it for an OAuth token at Google's token
//  endpoint, using the same FIREBASE_* environment variables as the
//  Firestore client. It does not touch firebase-admin at all:
//    - firebase-admin/auth crashes on Vercel (Node 22.24): its jwks-rsa
//      dependency require()s the ESM-only `jose` -> ERR_REQUIRE_ESM.
//    - borrowing the credential from the default firebase-admin app made
//      this depend on the app having been initialised first, which the dry
//      run did not do ("The default Firebase app does not exist").
//
//  Returns the shape the reminders use from listUsers():
//  { users: [{ uid, email, displayName, disabled, customClaims }], pageToken }
// -----------------------------------------------------------------

import { createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/identitytoolkit',
].join(' ');
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Service-account fields from the environment (Vercel stores the private
 * key with literal "\n" sequences). Throws naming whatever is missing.
 */
export function serviceAccountFromEnv(env = process.env) {
  const account = {
    projectId: env.FIREBASE_PROJECT_ID,
    clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  };
  const missing = [
    ['FIREBASE_PROJECT_ID', account.projectId],
    ['FIREBASE_CLIENT_EMAIL', account.clientEmail],
    ['FIREBASE_PRIVATE_KEY', account.privateKey],
  ].filter(([, v]) => !v).map(([name]) => name);
  if (missing.length) throw new Error(`Missing server environment variable(s): ${missing.join(', ')}`);
  return account;
}

const base64url = (input) => Buffer.from(input).toString('base64url');

/** A signed JWT-bearer assertion for Google's OAuth token endpoint. */
export function signServiceAccountJwt({ clientEmail, privateKey }, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: clientEmail,
    scope: SCOPES,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(privateKey, 'base64url')}`;
}

async function readError(res) {
  return (await res.text().catch(() => '')).slice(0, 300);
}

export function restAuthUsers({ projectId, clientEmail, privateKey, fetchImpl = globalThis.fetch }) {
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('restAuthUsers needs projectId, clientEmail and privateKey.');
  }
  let cached = null; // { token, expiresAt (ms) }

  async function accessToken() {
    if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token;
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signServiceAccountJwt({ clientEmail, privateKey }),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Getting a Google OAuth token failed: HTTP ${res.status} ${await readError(res)}`.trim());
    const body = await res.json();
    if (!body.access_token) throw new Error('Google OAuth token response had no access_token.');
    cached = { token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
    return cached.token;
  }

  return {
    async listUsers(maxResults = 1000, pageToken) {
      const url = new URL(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:batchGet`
      );
      url.searchParams.set('maxResults', String(maxResults));
      if (pageToken) url.searchParams.set('nextPageToken', pageToken);

      const res = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${await accessToken()}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Listing Firebase Auth users failed: HTTP ${res.status} ${await readError(res)}`.trim());
      const body = await res.json();
      return {
        users: (body.users || []).map((u) => ({
          uid: u.localId,
          email: u.email || undefined,
          displayName: u.displayName || undefined,
          disabled: u.disabled === true,
          customClaims: parseClaims(u.customAttributes),
        })),
        pageToken: body.nextPageToken || undefined,
      };
    },
  };
}

function parseClaims(raw) {
  if (!raw) return {};
  try {
    const claims = JSON.parse(raw);
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}
