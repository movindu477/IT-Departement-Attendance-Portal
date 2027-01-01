// api/_lib/authUsers.js
// -----------------------------------------------------------------
//  Lists Firebase Auth users for the reminder emails through the Identity
//  Toolkit REST API (accounts:batchGet), authorised with the Admin app's own
//  service-account credential.
//
//  Why not firebase-admin/auth: loading it pulls in jwks-rsa, which
//  require()s the ESM-only `jose`. On Vercel that crashed with
//  ERR_REQUIRE_ESM, and the cron only needs to list users - it never
//  verifies tokens - so it does not load that module at all.
//
//  Returns the same shape the reminders use from auth.listUsers():
//  { users: [{ uid, email, displayName, disabled, customClaims }], pageToken }
// -----------------------------------------------------------------

function parseClaims(raw) {
  if (!raw) return {};
  try {
    const claims = JSON.parse(raw);
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}

export function restAuthUsers({ credential, projectId, fetchImpl = globalThis.fetch }) {
  if (!credential?.getAccessToken) throw new Error('No Firebase Admin credential to list Auth users with.');
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not set, so Auth users cannot be listed.');

  return {
    async listUsers(maxResults = 1000, pageToken) {
      const { access_token: token } = await credential.getAccessToken();
      const url = new URL(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:batchGet`
      );
      url.searchParams.set('maxResults', String(maxResults));
      if (pageToken) url.searchParams.set('nextPageToken', pageToken);

      const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        throw new Error(`Listing Firebase Auth users failed: HTTP ${res.status} ${detail}`.trim());
      }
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
