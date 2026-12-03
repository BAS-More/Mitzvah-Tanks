// Test helper: the "id.secret" inside a sealed challenge cookie (see authChallengeSet in worker/auth.mjs), or '' when it opens to nothing.
// A plain "id.secret", as fixtures write it, is returned as it is. Independent of the Worker's own code on purpose.
import {createDecipheriv, hkdfSync} from 'node:crypto';
export function openChallenge(value, secret) {
  if (!value || !value.startsWith('v1.')) return value || '';
  const [, iv, body] = value.split('.'), bytes = Buffer.from(body, 'base64url');
  const key = Buffer.from(hkdfSync('sha256', secret, 'mitzvah-tank-sign-in', 'mt-auth-seal-v1', 32));
  try {
    const open = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    open.setAAD(Buffer.from('mt-auth-seal-v1')); open.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([open.update(bytes.subarray(0, -16)), open.final()]).toString();
  } catch { return ''; }
}
