// Sign-in contacts and hashing. Every top-level name here starts with "auth"
// because scripts/build.mjs concatenates the Worker modules into one scope.
// FIELD_AUTH_SECRET keys the HMACs directly and, through HKDF, the AES-GCM
// sealing of queued WhatsApp codes. Nothing here logs or returns a secret.
const authSecretMin = 32;
const authSealInfo = 'mt-auth-seal-v1';
const authSealSalt = 'mitzvah-tank-sign-in';
const authSealPattern = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
const authEmailLocal = /^[^\s<>@,;:"()[\]\\\x00-\x1f\x7f]+$/;
const authEmailDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

export function authSecretReady(env) {
  return typeof env?.FIELD_AUTH_SECRET === 'string' && env.FIELD_AUTH_SECRET.length >= authSecretMin;
}

// Returns {kind:'phone'|'email', value} in the one stored form, or null.
// Phones are digits only: 04xx xxx xxx becomes 614xxxxxxxx; other countries
// need a leading "+". Numbers are 8 to 15 digits after normalising.
export function authContact(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  const text = value.trim();
  if (text.includes('@')) return authEmail(text);
  return authPhone(text);
}

function authEmail(text) {
  const email = text.toLowerCase();
  if (email.length > 254) return null;
  const at = email.indexOf('@');
  const local = email.slice(0, at), domain = email.slice(at + 1);
  if (local.length < 1 || local.length > 64 || domain.includes('@')) return null;
  if (!authEmailLocal.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  if (!authEmailDomain.test(domain)) return null;
  return {kind: 'email', value: email};
}

function authPhone(text) {
  const plus = text.startsWith('+');
  const body = (plus ? text.slice(1) : text).replace(/[\s().-]/g, '');
  if (!/^[0-9]+$/.test(body)) return null;
  let digits = body;
  if (!plus && /^04[0-9]{8}$/.test(digits)) digits = '61' + digits.slice(1);
  else if (digits.startsWith('0')) return null;
  else if (/^610[0-9]{9}$/.test(digits)) digits = '61' + digits.slice(3);
  if (digits.length < 8 || digits.length > 15) return null;
  return {kind: 'phone', value: digits};
}

function authBytes(text) { return new TextEncoder().encode(text); }

function authB64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function authUnb64(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// HMAC-SHA-256 (lowercase hex) of purpose + "\n" + value under FIELD_AUTH_SECRET.
// The purpose keeps one use of the key from standing in for another.
export async function authMac(env, purpose, value) {
  if (!authSecretReady(env)) throw new Error('auth_secret_missing');
  if (typeof purpose !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(purpose) || typeof value !== 'string') throw new Error('auth_mac_input');
  const key = await crypto.subtle.importKey('raw', authBytes(env.FIELD_AUTH_SECRET), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, authBytes(purpose + '\n' + value)));
  return Array.from(sig, b => b.toString(16).padStart(2, '0')).join('');
}

async function authSealKey(env, usage) {
  if (!authSecretReady(env)) throw new Error('auth_secret_missing');
  const base = await crypto.subtle.importKey('raw', authBytes(env.FIELD_AUTH_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt: authBytes(authSealSalt), info: authBytes(authSealInfo)},
    base, {name: 'AES-GCM', length: 256}, false, [usage]);
}

// AES-GCM with a fresh random 96-bit IV on every call. Output: v1.<iv>.<ciphertext+tag>.
export async function authSeal(env, text) {
  if (typeof text !== 'string') throw new Error('auth_seal_input');
  const key = await authSealKey(env, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: authBytes(authSealInfo)}, key, authBytes(text)));
  return 'v1.' + authB64(iv) + '.' + authB64(sealed);
}

// Rejects (never returns garbage) for any value that was altered, truncated,
// sealed under another secret, or not produced by authSeal.
export async function authOpen(env, sealed) {
  if (typeof sealed !== 'string' || !authSealPattern.test(sealed)) throw new Error('auth_open_failed');
  const [, iv, body] = sealed.split('.');
  const key = await authSealKey(env, 'decrypt');
  try {
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: authUnb64(iv), additionalData: authBytes(authSealInfo)}, key, authUnb64(body));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('auth_open_failed');
  }
}
