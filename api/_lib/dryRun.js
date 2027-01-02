// api/_lib/dryRun.js
// -----------------------------------------------------------------
//  Pieces for /api/daily-maintenance?dryRun=true: the real job runs against
//  these instead of the real Firestore writes and the real mailer.
//
//  readOnlyFirestore() is deny-by-default. Known read calls pass through to
//  Firestore; set/update/delete/create/add and batch writes are RECORDED and
//  never executed; any other method (transactions, bulk writers, recursive
//  deletes, the raw `firestore` handle...) throws, so a write path added later
//  fails loudly in a dry run instead of quietly writing to production.
//
//  Read-your-writes, in memory only: a document read after the dry run
//  "wrote" it returns what was recorded, as the real run would see. On the
//  1st that is how the staff emails find the sheets the archive step made
//  moments earlier in the same run.
// -----------------------------------------------------------------

// Calls that only read or build a reference/query
const READ_CALLS = new Set([
  'get', 'doc', 'collection', 'where', 'select', 'limit', 'limitToLast', 'orderBy',
  'offset', 'startAt', 'startAfter', 'endAt', 'endBefore', 'count', 'isEqual',
]);
const RECORDED_WRITES = new Set(['set', 'update', 'delete', 'create', 'add']);
// Properties that would hand out an unwrapped, writable handle
const BLOCKED_PROPS = new Set(['firestore']);

const looksLikeRef = (v) => v && typeof v === 'object' && !(v instanceof Promise) && typeof v.get === 'function';

export function readOnlyFirestore(realDb) {
  const writes = [];
  const overlay = new Map(); // doc path -> data, or null once deleted

  const remember = (op, ref, data, merge) => {
    const path = ref?.path;
    if (!path) return;
    if (op.endsWith('delete')) { overlay.set(path, null); return; }
    const base = merge || op.endsWith('update') ? overlay.get(path) || {} : {};
    overlay.set(path, { ...base, ...data });
  };

  const overlaySnapshot = (ref, path) => {
    const data = overlay.get(path);
    return {
      id: path.split('/').pop(),
      ref,
      exists: data != null,
      data: () => (data == null ? undefined : { ...data }),
      get: (field) => data?.[field],
    };
  };

  const record = (op, ref, data, options) => {
    remember(op, ref, data, options?.merge === true);
    writes.push({
      op,
      path: ref?.path ?? null,
      // Field names only: values can be whole Excel files (base64)
      fields: data && typeof data === 'object' ? Object.keys(data).sort() : undefined,
    });
  };

  const wrap = (target) => new Proxy(target, {
    get(t, prop, receiver) {
      if (typeof prop === 'symbol') return t[prop];
      if (BLOCKED_PROPS.has(prop)) throw new Error(`dry run: "${prop}" is not available`);
      if (RECORDED_WRITES.has(prop)) {
        return async (data, options) => { record(prop, t, prop === 'delete' ? undefined : data, options); };
      }
      if (prop === 'get' && typeof t.path === 'string' && overlay.has(t.path)) {
        return async () => overlaySnapshot(receiver, t.path);
      }
      const value = t[prop];
      if (typeof value !== 'function') return looksLikeRef(value) ? wrap(value) : value;
      if (!READ_CALLS.has(prop)) {
        return () => { throw new Error(`dry run: ${prop}() is not allowed`); };
      }
      return (...args) => {
        const result = value.apply(t, args);
        return looksLikeRef(result) ? wrap(result) : result;
      };
    },
  });

  const batch = () => ({
    set: (ref, data, options) => record('batch.set', ref, data, options),
    update: (ref, data) => record('batch.update', ref, data),
    delete: (ref) => record('batch.delete', ref),
    create: (ref, data) => record('batch.create', ref, data),
    commit: async () => [],
  });

  const db = new Proxy(realDb, {
    get(t, prop) {
      if (prop === 'batch') return batch;
      if (prop === 'collection' || prop === 'doc') return (...args) => wrap(t[prop](...args));
      if (typeof prop === 'symbol') return t[prop];
      return () => { throw new Error(`dry run: db.${String(prop)} is not allowed`); };
    },
  });

  return { db, writes };
}

/** A mailer that keeps what it was given and sends nothing. */
export function recordingSender() {
  const outbox = [];
  const sendEmail = async ({ to, subject, attachments = [] }) => {
    outbox.push({
      to,
      subject,
      attachments: attachments.map((a) => ({ filename: a.filename, bytes: a.content?.length ?? 0 })),
    });
    return { messageId: `dry-run-${outbox.length}` };
  };
  return { sendEmail, outbox };
}
