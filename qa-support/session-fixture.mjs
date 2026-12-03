// Test fixture: real members and real sessions for suites that run the Worker in Node.
// Sessions are stored as production stores them (see authCreateSession in worker/auth.mjs): the
// cookie holds a random 43-character token and the database holds only its SHA-256 hash.
// `db` is a node:sqlite DatabaseSync that has every migration applied.
import {createHash, randomBytes, randomUUID} from 'node:crypto';

export const sessionCookieName = '__Host-mt_session';
const day = 24 * 60 * 60 * 1000;

// Inserts one account_members row. `subject` is the member's stored subject (it owns receipts).
export function seedMember(db, {id, subject = id, name = id, email = '', role = 'driver', positionId = null, status = 'active', profileName = null} = {}) {
  if (!id) throw new Error('seedMember needs an id');
  const memberRole = status === 'active' ? role : null;
  db.prepare('INSERT INTO account_members(id,subject,name,email,status,role,position_id,profile_name) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, subject, name, email, status, memberRole, status === 'active' ? positionId : null, profileName);
  return id;
}

// Inserts one account_contacts row (verified now unless told otherwise).
export function seedContact(db, memberId, kind, value, verifiedAt = Date.now()) {
  db.prepare('INSERT INTO account_contacts(member_id,kind,value,verified_at,created_at) VALUES(?,?,?,?,?)')
    .run(memberId, kind, value, verifiedAt, Date.now());
}

// Creates a session for `memberId` and resolves to the Cookie request-header value that uses it.
// Options set the stored times (for expired or idle sessions); the defaults are a fresh
// session that passes the extra check, unless the member has two verified contacts. checkedAt: null is unchecked.
export async function sessionCookie(db, memberId, {createdAt = Date.now(), lastUsedAt = createdAt, expiresAt = createdAt + 90 * day, checkedAt, signedInKind = null} = {}) {
  const token = randomBytes(32).toString('base64url');
  const verified = db.prepare('SELECT count(*) AS n FROM account_contacts WHERE member_id=? AND verified_at IS NOT NULL').get(memberId).n;
  const checked = checkedAt === undefined ? (verified <= 1 ? createdAt : null) : checkedAt;
  db.prepare('INSERT INTO account_sessions(id,token_hash,member_id,created_at,last_used_at,expires_at,checked_at,signed_in_kind) VALUES(?,?,?,?,?,?,?,?)')
    .run(randomUUID(), createHash('sha256').update(token).digest('hex'), memberId, createdAt, lastUsedAt, expiresAt, checked, signedInKind);
  return sessionCookieName + '=' + token;
}

// One session per member for a whole suite: the usual case needs no more than that. The pending promise is cached at once,
// so overlapping callers share one session; a failed creation is forgotten, so a later call can try again.
const cache = new WeakMap();
export function memberCookie(db, memberId) {
  let byMember = cache.get(db);
  if (!byMember) cache.set(db, byMember = new Map());
  if (!byMember.has(memberId)) {
    const pending = sessionCookie(db, memberId).catch(error => { if (byMember.get(memberId) === pending) byMember.delete(memberId); throw error; });
    byMember.set(memberId, pending);
  }
  return byMember.get(memberId);
}

// The Cookie request header with only the session cookie replaced by `session` ("name=value"), or removed when `session` is null.
// Every other cookie (the sign-in challenge, anything else) is kept. Returns '' when nothing is left.
export function replaceSessionCookie(header, session) {
  const kept = String(header || '').split(/;\s*/).filter(c => c && !c.startsWith(sessionCookieName + '='));
  if (session) kept.push(session);
  return kept.join('; ');
}

// Request headers for a signed-in member, merged over `extra`.
export async function asMember(db, memberId, extra = {}) {
  return {cookie: await memberCookie(db, memberId), ...extra};
}
